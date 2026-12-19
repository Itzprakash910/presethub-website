const jwt = require('jsonwebtoken');
const { User } = require('../models');
const mongoose = require('mongoose');

const JWT_SECRET = process.env.JWT_SECRET;

const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.header('Authorization');
    const cookieToken = req.cookies?.ph_auth || '';
    const token = authHeader
      ? (authHeader.startsWith('Bearer ') ? authHeader.substring(7) : authHeader)
      : cookieToken;

    if (!token) {
      return res.status(401).json({
        error: 'Access denied. No token provided.'
      });
    }

    if (!token || token === 'null' || token === 'undefined' || token.length < 10) {
      return res.status(401).json({
        error: 'Access denied. Invalid token format.'
      });
    }

    let decoded;

    try {
      decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        return res.status(401).json({
          error: 'Token expired.',
          code: 'TOKEN_EXPIRED'
        });
      }

      if (err.name === 'JsonWebTokenError') {
        return res.status(401).json({
          error: 'Invalid token.',
          code: 'INVALID_TOKEN'
        });
      }

      throw err;
    }

    // Only a normal sign-in token (no purpose) or the Telegram bot's own 10-minute token may act as a user.
    // Download tickets and any other purpose-bound token are refused here.
    if (decoded.purpose && decoded.purpose !== 'bot') {
      return res.status(401).json({ error: 'Invalid token.', code: 'INVALID_TOKEN' });
    }
    if (!mongoose.Types.ObjectId.isValid(decoded.id)) {
      return res.status(401).json({
        error: 'Invalid user ID.'
      });
    }

    const user = await User.findById(decoded.id)
      .select('role adminRole status sessionVersion email')
      .lean();

    if (!user) {
      return res.status(401).json({
        error: 'User no longer exists.'
      });
    }

    const tokenVersion = Number.isInteger(decoded.ver) ? decoded.ver : 0;
    if (tokenVersion !== Number(user.sessionVersion || 0)) {
      return res.status(401).json({ error: 'Session expired. Please log in again.', code: 'SESSION_EXPIRED' });
    }

    if (user.status === 'blocked' || user.status === 'deactivated') {
      return res.status(403).json({
        error: 'Account is blocked or deactivated.'
      });
    }

    // Update activity without waiting for DB write.
    User.updateOne(
      { _id: decoded.id },
      {
        $set: {
          lastActive: new Date()
        },
        $inc: {
          commandsCount: 1
        }
      }
    ).catch(err => {
      console.warn('Activity update failed:', err.message);
    });

    req.user = {
      id: decoded.id,
      email: decoded.email,
      role: user.role,
      adminRole: user.role === 'admin' ? (user.adminRole || 'super') : '',
      mfa: decoded.mfa === true,            // this session passed the authenticator code at sign-in
      viaBot: decoded.purpose === 'bot'     // Telegram bot token: never a web session
    };

    req.token = token;
    // The bot's token is never copied into a browser cookie.
    if (!req.user.viaBot && req.cookies?.ph_auth !== token && typeof res.cookie === 'function') {
      res.cookie('ph_auth', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 7 * 24 * 60 * 60 * 1000,
        path: '/'
      });
    }

    next();

  } catch (error) {
    console.error('Auth middleware error:', error);

    return res.status(500).json({
      error: 'Authentication error.'
    });
  }
};


const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.header('Authorization');
    const cookieToken = req.cookies?.ph_auth || '';
    const token = authHeader
      ? (authHeader.startsWith('Bearer ') ? authHeader.substring(7) : authHeader)
      : cookieToken;

    if (!token || token.length < 10) return next();

    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    if (decoded.purpose && decoded.purpose !== 'bot') return next();
    if (!mongoose.Types.ObjectId.isValid(decoded.id)) return next();

    const user = await User.findById(decoded.id).select('role status sessionVersion').lean();
    if (!user || user.status === 'blocked' || user.status === 'deactivated') return next();

    const tokenVersion = Number.isInteger(decoded.ver) ? decoded.ver : 0;
    if (tokenVersion !== Number(user.sessionVersion || 0)) return next();

    req.user = {
      id: decoded.id,
      email: decoded.email,
      role: user.role,
      mfa: decoded.mfa === true,
      viaBot: decoded.purpose === 'bot'
    };

    User.updateOne(
      { _id: decoded.id },
      { $set: { lastActive: new Date() } }
    ).catch(() => {});
  } catch (_) {}

  next();
};


const authorize = (...roles) => (req, res, next) => {

  if (!req.user) {
    return res.status(401).json({
      error: 'Authentication required'
    });
  }

  if (!roles.includes(req.user.role)) {
    return res.status(403).json({
      error: 'Access denied.'
    });
  }

  next();
};


const isAdmin = authorize('admin');

// Internal token for the Telegram bot (short-lived, carries the session version).
const signBotToken = (user) => jwt.sign(
  { purpose: 'bot', id: String(user._id), email: user.email, role: user.role, ver: Number(user.sessionVersion || 0) },
  JWT_SECRET,
  { expiresIn: '10m', algorithm: 'HS256' }
);


module.exports = authenticate;
module.exports.authenticate = authenticate;
module.exports.optionalAuth = optionalAuth;
module.exports.authorize = authorize;
module.exports.isAdmin = isAdmin;
module.exports.signBotToken = signBotToken;
module.exports.JWT_SECRET = JWT_SECRET;
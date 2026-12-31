// One place for "what ranks first". Change the weights here.
const n = f => ({ $ifNull: [f, 0] });
const size = f => ({ $size: { $ifNull: [f, []] } });
const times = (v, w) => ({ $multiply: [v, w] });

// Presets: comments must be looked up first (see PRESET_LOOKUP). Rating counts more when more people rated.
const PRESET_LOOKUP = { $lookup: { from: 'comments', localField: '_id', foreignField: 'presetId', pipeline: [{ $project: { _id: 1 } }], as: 'commentDocs' } };
const presetScore = { $add: [times(size('$likes'), 3), times(size('$commentDocs'), 4), times(n('$shares'), 5), times(n('$downloads'), 2), times(n('$views'), 0.1), times(times(n('$avgRating'), size('$reviews')), 2)] };
// Shayari and text prompts have no star rating.
const textScore = { $add: [times(size('$likes'), 3), times(n('$commentsCount'), 4), times(n('$shares'), 5), times(n('$copies'), 2), times(n('$views'), 0.1)] };
const creatorScore = { $add: [times('$followers', 10), times('$presetCount', 5), times('$textCount', 3), times('$totalLikes', 2), '$totalDownloads', times('$totalViews', 0.05)] };

module.exports = { PRESET_LOOKUP, presetScore, textScore, creatorScore };

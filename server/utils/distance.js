/**
 * Computes Euclidean distance between two points (x, y)
 */
function distance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

module.exports = { distance };

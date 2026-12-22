// Use the persisted MongoDB identity, not a client value or a count-based sequence.
// Full ObjectId hex preserves uniqueness across estates, including concurrent inserts.
export function unitReferenceForId(id) {
  const hex = String(id);
  if (!/^[0-9a-f]{24}$/i.test(hex)) throw new Error('Invalid unit identity');
  return 'UNIT-' + hex.toUpperCase();
}

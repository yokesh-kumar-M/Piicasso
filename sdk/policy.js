export function valid(p) {
  return (
    p &&
    Object.keys(p).length === 3 &&
    Number.isInteger(p.minimum) &&
    p.minimum >= 8 &&
    p.minimum <= 32 &&
    typeof p.organization === "boolean" &&
    typeof p.common === "boolean"
  );
}

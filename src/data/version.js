/* Bumped whenever cached data changes. The shell re-renders for a finished load only if this moved, so a load that
 * resolves from cache does not trigger another render (which would loop, and reset hover and focus every time). */
let v = 0;
export const bump = () => { v++; };
export const version = () => v;

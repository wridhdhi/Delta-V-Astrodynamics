/**
 * GLSL shared by the ray-cast globes (Planet, Globe): grid lines, round-dotted
 * lines that keep their dots round at any zoom, and the body-fixed graticule.
 * Needs fwidth and a vec3 INK defined before it.
 */

/** Graticule: dotted minor lines and solid major lines, deg (plus the equator and prime meridian). */
export const GRID_MINOR_DEG = 10
export const GRID_MAJOR_DEG = 30

export const GRATICULE_GLSL = /* glsl */ `
          float gridLine(float x, float spacing) {
            float f = abs(fract(x / spacing + 0.5) - 0.5) * spacing;
            float w = fwidth(x);
            return 1.0 - smoothstep(0.5 * w, 1.5 * w, f);
          }

          // Round dot of radius DOT_R px at multiples of period along a line. across:
          // distance to the line, t: coordinate along it; w*: their screen derivatives.
          const float DOT_R = 1.05;
          float dotAt(float across, float wA, float t, float wT, float period) {
            float f = abs(fract(t / period + 0.5) - 0.5) * period;
            float d = length(vec2(across / max(wA, 1e-9), f / max(wT, 1e-9)));
            return 1.0 - smoothstep(DOT_R - 0.6, DOT_R + 0.6, d);
          }

          // Dotted line at multiples of spacing in x. The dots stay round and DOT_R px at
          // any zoom: their period starts at basePeriod and halves whenever they would be
          // more than 16 px apart, the in-between dots fading in, so they never stretch into dashes.
          float dotted(float x, float wX, float spacing, float t, float wT, float basePeriod) {
            float across = abs(fract(x / spacing + 0.5) - 0.5) * spacing;
            float l = clamp(log2(basePeriod / max(wT, 1e-9) / 8.0), 0.0, 14.0);
            float n = floor(l);
            float p = basePeriod / exp2(n);
            float a = dotAt(across, wX, t, wT, p);
            float b = dotAt(across, wX, t, wT, 0.5 * p);
            return max(a, b * smoothstep(0.15, 0.85, l - n));
          }

          // A grid level fades out as its lines crowd together on screen.
          float clear(float gx, float gy, float spacing) {
            float d = max(fwidth(gx), fwidth(gy)) / spacing;
            return 1.0 - smoothstep(0.06, 0.16, d);
          }

          // Line of a given screen width (px) at multiples of spacing, with the derivative w given.
          float lineW(float x, float spacing, float w, float px) {
            float f = abs(fract(x / spacing + 0.5) - 0.5) * spacing;
            return 1.0 - smoothstep((0.5 * px - 0.5) * w, (0.5 * px + 0.5) * w, f);
          }

          // Earth-fixed graticule on unit vector e (z = spin axis, x = prime meridian):
          //  minor: dotted lines every ${GRID_MINOR_DEG}°, dots evenly spaced along the arc;
          //  major: hairlines every ${GRID_MAJOR_DEG}°;
          //  axes:  the equator and the prime meridian (0° / 180°), heavier.
          float graticule(vec3 e) {
            float lat = degrees(asin(clamp(e.z, -1.0, 1.0)));
            float lon = degrees(atan(e.y, e.x));
            // Same longitude, seam at 0° instead of ±180°: the smaller derivative is the true one.
            float lon2 = degrees(atan(-e.y, -e.x));
            float wLat = fwidth(lat);
            float wLon = min(fwidth(lon), fwidth(lon2));
            float cl = cos(radians(lat));
            // Meridians crowd at the poles: fade them out there.
            float polar = smoothstep(86.0, 78.0, abs(lat));
            // Arc length along a parallel, in degrees of a great circle.
            float along = lon * cl;
            float wAlong = wLon * cl;

            float mn = ${GRID_MINOR_DEG.toFixed(1)};
            float dotP = mn * 0.25;
            // Minor levels drop out when their lines would be closer than ~8 px.
            float minorClear = 1.0 - smoothstep(0.08, 0.14, max(wLat, wAlong) / mn);
            float minor = max(dotted(lat, wLat, mn, along, wAlong, dotP), dotted(lon, wLon, mn, lat, wLat, dotP) * polar) * minorClear;

            float mj = ${GRID_MAJOR_DEG.toFixed(1)};
            float major = max(lineW(lat, mj, wLat, 1.3), lineW(lon, mj, wLon, 1.3) * polar);

            // The equator and the 0° / 180° meridian: the axes the labels count from.
            float axes = max(lineW(lat, 360.0, wLat, 2.0), lineW(lon, 180.0, wLon, 2.0) * smoothstep(89.0, 84.0, abs(lat)));
            return max(max(0.5 * minor, 0.4 * major), 0.66 * axes);
          }
`

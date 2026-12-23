/**
 * Non-blocking optional browser geolocation capture.
 * Resolves to { latitude, longitude } if granted within timeoutMs, or null otherwise.
 * Never throws or blocks login/reset flows if blocked or unsupported.
 */
export function getOptionalGpsCoordinates(timeoutMs = 3000) {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve(null);
      return;
    }

    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const timer = setTimeout(() => done(null), timeoutMs + 200);

    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          clearTimeout(timer);
          const lat = pos?.coords?.latitude;
          const lng = pos?.coords?.longitude;
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            done({
              latitude: Number(lat.toFixed(7)),
              longitude: Number(lng.toFixed(7)),
            });
          } else {
            done(null);
          }
        },
        () => {
          clearTimeout(timer);
          done(null);
        },
        {
          enableHighAccuracy: false,
          timeout: timeoutMs,
          maximumAge: 60000,
        }
      );
    } catch {
      clearTimeout(timer);
      done(null);
    }
  });
}

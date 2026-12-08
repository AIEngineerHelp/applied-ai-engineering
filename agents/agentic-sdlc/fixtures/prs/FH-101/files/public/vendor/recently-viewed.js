// "Recently viewed" tracker supplied by the marketing team, loaded synchronously in <head>.
// For this example it simulates a slow third-party tag with a time-boxed busy loop, so the
// performance measurement is repeatable across machines.
(function () {
  const start = performance.now();
  let checksum = 0;
  while (performance.now() - start < 2800) checksum = (checksum + Math.random()) % 1000;
  window.__recentlyViewed = { items: [], checksum };
})();

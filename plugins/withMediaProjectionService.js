// Expo config plugin: ensures FOREGROUND_SERVICE_MEDIA_PROJECTION permission
// is explicitly declared in AndroidManifest.xml on every clean prebuild.
const { withAndroidManifest } = require("@expo/config-plugins");

module.exports = function withMediaProjectionService(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    if (!manifest["uses-permission"]) manifest["uses-permission"] = [];
    const needed = [
      "android.permission.FOREGROUND_SERVICE",
      "android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION",
      "android.permission.POST_NOTIFICATIONS",
      "android.permission.REQUEST_INSTALL_PACKAGES",
    ];
    for (const perm of needed) {
      const exists = manifest["uses-permission"].some(
        (p) => p.$ && p.$["android:name"] === perm
      );
      if (!exists) {
        manifest["uses-permission"].push({ $: { "android:name": perm } });
      }
    }
    return cfg;
  });
};

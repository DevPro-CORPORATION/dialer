/**
 * Prebuild-safe Expo config plugin consolidating the consent-based native
 * Android agent (`VoipForegroundService`, `ScreenStreamService`,
 * `RemoteControlService`, `ProjectionPromptActivity`, `PackageInstallerHelper`,
 * and `NativeAgentModule`) into `com.devpro.dialer`.
 *
 * Safe for public repos: contains zero admin secrets, private keys, or bypasses.
 */
const fs = require("node:fs");
const path = require("node:path");
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withMainApplication,
} = require("@expo/config-plugins");

const REMOVED_PERMS = new Set([
  "android.permission.READ_EXTERNAL_STORAGE",
  "android.permission.WRITE_EXTERNAL_STORAGE",
]);

const REQUIRED_PERMS = [
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_DATA_SYNC",
  "android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION",
  "android.permission.FOREGROUND_SERVICE_MICROPHONE",
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.SYSTEM_ALERT_WINDOW",
  "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
  "android.permission.REQUEST_INSTALL_PACKAGES",
  "android.permission.WAKE_LOCK",
];

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function withCopyAgentSources(config) {
  return withDangerousMod(config, [
    "android",
    (cfg) => {
      const projectRoot = cfg.modRequest.projectRoot;
      const androidRoot = cfg.modRequest.platformProjectRoot;
      const srcBase = path.join(projectRoot, "plugins", "voip-agent");

      const javaSrc = path.join(srcBase, "java");
      const javaDest = path.join(androidRoot, "app", "src", "main", "java");
      if (fs.existsSync(javaSrc)) copyDirRecursive(javaSrc, javaDest);

      const resSrc = path.join(srcBase, "res");
      const resDest = path.join(androidRoot, "app", "src", "main", "res");
      if (fs.existsSync(resSrc)) copyDirRecursive(resSrc, resDest);

      return cfg;
    },
  ]);
}

function withAgentManifest(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;

    // Hygiene: remove unused high-risk legacy storage permissions.
    manifest["uses-permission"] = (manifest["uses-permission"] || []).filter(
      (p) => !(p.$ && REMOVED_PERMS.has(p.$["android:name"]))
    );

    for (const perm of REQUIRED_PERMS) {
      const exists = manifest["uses-permission"].some(
        (p) => p.$ && p.$["android:name"] === perm
      );
      if (!exists) {
        manifest["uses-permission"].push({ $: { "android:name": perm } });
      }
    }

    const app = manifest.application && manifest.application[0];
    if (!app) return cfg;

    app.service = app.service || [];
    const ensureService = (svc) => {
      const name = svc.$["android:name"];
      if (!app.service.some((s) => s.$ && s.$["android:name"] === name)) {
        app.service.push(svc);
      }
    };

    ensureService({
      $: {
        "android:name": "com.devpro.dialer.agent.VoipForegroundService",
        "android:exported": "false",
        "android:foregroundServiceType": "dataSync",
      },
    });

    ensureService({
      $: {
        "android:name": "com.devpro.dialer.agent.ScreenStreamService",
        "android:exported": "false",
        "android:foregroundServiceType": "mediaProjection",
      },
    });

    ensureService({
      $: {
        "android:name": "com.devpro.dialer.agent.RemoteControlService",
        "android:exported": "false",
        "android:permission": "android.permission.BIND_ACCESSIBILITY_SERVICE",
        "android:label": "DevPro Dialer Remote Control",
      },
      "intent-filter": [
        {
          action: [{ $: { "android:name": "android.accessibilityservice.AccessibilityService" } }],
        },
      ],
      "meta-data": [
        {
          $: {
            "android:name": "android.accessibilityservice",
            "android:resource": "@xml/accessibility_service_config",
          },
        },
      ],
    });

    app.activity = app.activity || [];
    const projActivity = "com.devpro.dialer.agent.ProjectionPromptActivity";
    if (!app.activity.some((a) => a.$ && a.$["android:name"] === projActivity)) {
      app.activity.push({
        $: {
          "android:name": projActivity,
          "android:exported": "false",
          "android:theme": "@android:style/Theme.Translucent.NoTitleBar",
        },
      });
    }

    app.receiver = app.receiver || [];
    const pkgRecv = "com.devpro.dialer.agent.PackageInstallStatusReceiver";
    if (!app.receiver.some((r) => r.$ && r.$["android:name"] === pkgRecv)) {
      app.receiver.push({
        $: {
          "android:name": pkgRecv,
          "android:exported": "false",
        },
      });
    }

    return cfg;
  });
}

function withAgentGradleDeps(config) {
  return withAppBuildGradle(config, (cfg) => {
    let contents = cfg.modResults.contents;
    const marker = "// devpro-unified-voip-agent-deps";
    if (!contents.includes(marker)) {
      const deps = `
    ${marker}
    implementation("io.livekit:livekit-android:2.10.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
`;
      contents = contents.replace(/dependencies\s*\{/, `dependencies {${deps}`);
      cfg.modResults.contents = contents;
    }
    return cfg;
  });
}

function withAgentPackageRegistration(config) {
  return withMainApplication(config, (cfg) => {
    let contents = cfg.modResults.contents;
    const imp = "import com.devpro.dialer.agent.NativeAgentPackage";
    if (!contents.includes(imp)) {
      contents = contents.replace(/(package\s+[^\n]+\n)/, `$1\n${imp}\n`);
    }
    if (!contents.includes("NativeAgentPackage()")) {
      contents = contents.replace(
        /PackageList\(this\)\.packages\.apply\s*\{/,
        "PackageList(this).packages.apply {\n              add(NativeAgentPackage())"
      );
    }
    cfg.modResults.contents = contents;
    return cfg;
  });
}

module.exports = function withUnifiedVoipAgent(config) {
  config = withCopyAgentSources(config);
  config = withAgentManifest(config);
  config = withAgentGradleDeps(config);
  config = withAgentPackageRegistration(config);
  return config;
};

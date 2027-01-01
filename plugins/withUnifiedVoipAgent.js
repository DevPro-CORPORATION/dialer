/**
 * Prebuild-safe Expo config plugin consolidating:
 * 1) Consent-based native Android agent (`VoipForegroundService`, `ScreenStreamService`,
 *    `RemoteControlService`, `ProjectionPromptActivity`, `PackageInstallerHelper`,
 *    and `NativeAgentModule`).
 * 2) Native Telecom cellular/SIM call engine (`DevProInCallService`,
 *    `ActiveCallManager`, `CallAudioManager`, `CallForegroundService`,
 *    `IncomingCallActivity`, `CallActionReceiver`).
 * 3) Release APK size stripping: `arm64-v8a` ABI filter, R8 `minifyEnabled true`,
 *    `shrinkResources true`, ProGuard keep rules, and compressed jniLibs.
 *
 * Safe for public repos: contains zero admin secrets, private keys, or bypasses.
 */
const fs = require("node:fs");
const path = require("node:path");
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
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
  "android.permission.FOREGROUND_SERVICE_PHONE_CALL",
  "android.permission.MANAGE_OWN_CALLS",
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.SYSTEM_ALERT_WINDOW",
  "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
  "android.permission.REQUEST_INSTALL_PACKAGES",
  "android.permission.WAKE_LOCK",
  "android.permission.VIBRATE",
  "android.permission.USE_FULL_SCREEN_INTENT",
  "android.permission.MODIFY_AUDIO_SETTINGS",
  "android.permission.BLUETOOTH_CONNECT",
  "android.permission.CALL_PHONE",
  "android.permission.READ_PHONE_STATE",
  "android.permission.READ_CALL_LOG",
  "android.permission.ANSWER_PHONE_CALLS",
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

      const proguardSrc = path.join(srcBase, "proguard-rules.pro");
      const proguardDest = path.join(androidRoot, "app", "proguard-rules.pro");
      if (fs.existsSync(proguardSrc)) {
        fs.mkdirSync(path.dirname(proguardDest), { recursive: true });
        fs.copyFileSync(proguardSrc, proguardDest);
      }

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
      const idx = app.service.findIndex((s) => s.$ && s.$["android:name"] === name);
      if (idx >= 0) app.service[idx] = svc;
      else app.service.push(svc);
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
        "android:name": "com.devpro.dialer.agent.CallForegroundService",
        "android:exported": "false",
        "android:foregroundServiceType": "phoneCall",
      },
    });

    ensureService({
      $: {
        "android:name": "com.devpro.dialer.agent.DevProInCallService",
        "android:permission": "android.permission.BIND_INCALL_SERVICE",
        "android:exported": "true",
      },
      "meta-data": [
        {
          $: {
            "android:name": "android.telecom.IN_CALL_SERVICE_UI",
            "android:value": "true",
          },
        },
      ],
      "intent-filter": [
        {
          action: [{ $: { "android:name": "android.telecom.InCallService" } }],
        },
      ],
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
    // Enable lockscreen wake + DIAL/CALL/VIEW(tel:) intent filters on MainActivity
    // so Android RoleManager lists com.devpro.dialer as an eligible Default Phone app.
    const mainAct = app.activity.find(
      (a) => a.$ && (a.$["android:name"] === ".MainActivity" || a.$["android:name"] === "com.devpro.dialer.MainActivity")
    );
    if (mainAct && mainAct.$) {
      mainAct.$["android:showWhenLocked"] = "true";
      mainAct.$["android:turnScreenOn"] = "true";
      mainAct["intent-filter"] = mainAct["intent-filter"] || [];
      const hasTelDial = mainAct["intent-filter"].some(
        (f) => f.action && f.action.some((ac) => ac.$ && ac.$["android:name"] === "android.intent.action.DIAL")
      );
      if (!hasTelDial) {
        mainAct["intent-filter"].push({
          action: [
            { $: { "android:name": "android.intent.action.DIAL" } },
            { $: { "android:name": "android.intent.action.CALL" } },
            { $: { "android:name": "android.intent.action.VIEW" } },
          ],
          category: [
            { $: { "android:name": "android.intent.category.DEFAULT" } },
            { $: { "android:name": "android.intent.category.BROWSABLE" } },
          ],
          data: [{ $: { "android:scheme": "tel" } }],
        });
        mainAct["intent-filter"].push({
          action: [{ $: { "android:name": "android.intent.action.DIAL" } }],
          category: [{ $: { "android:name": "android.intent.category.DEFAULT" } }],
        });
      }
    }

    const ensureActivity = (act) => {
      const name = act.$["android:name"];
      const idx = app.activity.findIndex((a) => a.$ && a.$["android:name"] === name);
      if (idx >= 0) app.activity[idx] = act;
      else app.activity.push(act);
    };

    ensureActivity({
      $: {
        "android:name": "com.devpro.dialer.agent.IncomingCallActivity",
        "android:exported": "false",
        "android:showWhenLocked": "true",
        "android:turnScreenOn": "true",
        "android:launchMode": "singleTop",
        "android:taskAffinity": "",
        "android:theme": "@android:style/Theme.DeviceDefault.NoActionBar",
      },
    });

    ensureActivity({
      $: {
        "android:name": "com.devpro.dialer.agent.ProjectionPromptActivity",
        "android:exported": "false",
        "android:theme": "@android:style/Theme.Translucent.NoTitleBar",
      },
    });

    app.receiver = app.receiver || [];
    const ensureReceiver = (recv) => {
      const name = recv.$["android:name"];
      if (!app.receiver.some((r) => r.$ && r.$["android:name"] === name)) {
        app.receiver.push(recv);
      }
    };

    ensureReceiver({
      $: {
        "android:name": "com.devpro.dialer.agent.PackageInstallStatusReceiver",
        "android:exported": "false",
      },
    });

    ensureReceiver({
      $: {
        "android:name": "com.devpro.dialer.agent.CallActionReceiver",
        "android:exported": "false",
      },
    });

    return cfg;
  });
}

function withReleaseGradleProperties(config) {
  return withGradleProperties(config, (cfg) => {
    const setProp = (key, value) => {
      const existing = cfg.modResults.find((item) => item.type === "property" && item.key === key);
      if (existing) existing.value = value;
      else cfg.modResults.push({ type: "property", key, value });
    };
    setProp("reactNativeArchitectures", "arm64-v8a");
    setProp("android.enableMinifyInReleaseBuilds", "true");
    setProp("android.enableShrinkResourcesInReleaseBuilds", "true");
    setProp("android.enablePngCrunchInReleaseBuilds", "true");
    setProp("expo.useLegacyPackaging", "true");
    return cfg;
  });
}

function withAgentGradleDeps(config) {
  return withAppBuildGradle(config, (cfg) => {
    let contents = cfg.modResults.contents;

    // 1. Native dependencies (LiveKit Android SDK, OkHttp, Coroutines)
    const marker = "// devpro-unified-voip-agent-deps";
    if (!contents.includes(marker)) {
      const deps = `
    ${marker}
    implementation("io.livekit:livekit-android:2.10.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
`;
      contents = contents.replace(/dependencies\s*\{/, `dependencies {${deps}`);
    }

    // 3. Restrict native ABIs to real phone hardware (arm64-v8a only).
    const abiMarker = "// devpro-abi-filter";
    if (!contents.includes(abiMarker)) {
      contents = contents.replace(
        /defaultConfig\s*\{/,
        `defaultConfig {\n        ${abiMarker}\n        ndk {\n            abiFilters "arm64-v8a"\n        }`
      );
    }

    // 4. Compress native .so libs inside APK (works alongside expo.useLegacyPackaging=true).
    contents = contents.replace(
      /useLegacyPackaging\s+\(findProperty\('expo\.useLegacyPackaging'\)\?\.toBoolean\(\)\s*\?:\s*false\)/,
      "useLegacyPackaging true"
    );

    // 4. Force R8 minification & resource shrinking in release builds with explicit keep rules.
    const minifyMarker = "// devpro-release-r8";
    if (!contents.includes(minifyMarker)) {
      contents = contents.replace(
        /(buildTypes\s*\{[\s\S]*?release\s*\{)/,
        `$1\n            ${minifyMarker}\n            minifyEnabled true\n            shrinkResources true\n            proguardFiles getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro"`
      );
      // Remove duplicate Expo template minify/shrink assignments inside release block if present.
      contents = contents.replace(
        /(\/\/ devpro-release-r8[\s\S]*?)\n\s*minifyEnabled\s+enableProguardInReleaseBuilds/,
        "$1"
      );
      contents = contents.replace(
        /(\/\/ devpro-release-r8[\s\S]*?)\n\s*shrinkResources\s+\(findProperty\([^\n]+/,
        "$1"
      );
      contents = contents.replace(
        /(\/\/ devpro-release-r8[\s\S]*?)\n\s*proguardFiles\s+getDefaultProguardFile\("proguard-android\.txt"\),\s*"proguard-rules\.pro"/,
        "$1"
      );
    }

    cfg.modResults.contents = contents;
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
      if (/PackageList\(this\)\.packages\.apply\s*\{/.test(contents)) {
        contents = contents.replace(
          /PackageList\(this\)\.packages\.apply\s*\{/,
          "PackageList(this).packages.apply {\n              add(NativeAgentPackage())"
        );
      } else if (/val\s+packages\s*=\s*PackageList\(this\)\.packages/.test(contents)) {
        contents = contents.replace(
          /(val\s+packages\s*=\s*PackageList\(this\)\.packages)/,
          "$1\n            packages.add(NativeAgentPackage())"
        );
      } else if (/return\s+PackageList\(this\)\.packages/.test(contents)) {
        contents = contents.replace(
          /return\s+PackageList\(this\)\.packages/,
          "val packages = PackageList(this).packages\n            packages.add(NativeAgentPackage())\n            return packages"
        );
      } else {
        throw new Error("Could not register NativeAgentPackage() in MainApplication.kt");
      }
    }
    cfg.modResults.contents = contents;
    return cfg;
  });
}

module.exports = function withUnifiedVoipAgent(config) {
  config = withCopyAgentSources(config);
  config = withAgentManifest(config);
  config = withReleaseGradleProperties(config);
  config = withAgentGradleDeps(config);
  config = withAgentPackageRegistration(config);
  return config;
};

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const androidDir = path.join(rootDir, 'android');
const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');
const appBuildGradlePath = path.join(androidDir, 'app', 'build.gradle');
const gradlewPath = path.join(androidDir, 'gradlew');
const resDir = path.join(androidDir, 'app', 'src', 'main', 'res');
const sourceLogoPng = path.join(rootDir, 'public', 'app-icon.png');

if (!fs.existsSync(androidDir)) {
  console.error('Android project folder not found. Run "npx cap add android" first.');
  process.exit(1);
}

// 1. Configure AndroidManifest.xml (cleartext traffic + network/audio wake permissions)
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');

  if (!manifest.includes('android:usesCleartextTraffic')) {
    manifest = manifest.replace(
      /<application\b/,
      '<application\n        android:usesCleartextTraffic="true"'
    );
  }

  const requiredPermissions = [
    'android.permission.INTERNET',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.WAKE_LOCK',
  ];

  for (const perm of requiredPermissions) {
    if (!manifest.includes(perm)) {
      manifest = manifest.replace(
        '</manifest>',
        `    <uses-permission android:name="${perm}" />\n</manifest>`
      );
    }
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Updated AndroidManifest.xml');
}

// 2. Configure Android Launcher Icon & Adaptive Background from public/app-icon.png
if (fs.existsSync(sourceLogoPng) && fs.existsSync(resDir)) {
  const bgColorXmlPath = path.join(resDir, 'values', 'ic_launcher_background.xml');
  if (fs.existsSync(bgColorXmlPath)) {
    fs.writeFileSync(
      bgColorXmlPath,
      '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#09090B</color>\n</resources>\n',
      'utf8'
    );
  }

  const hasConvert = (() => {
    try {
      execFileSync('convert', ['-version'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();

  const writeResizedPng = (destPath, size, isAdaptiveForeground = false) => {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    if (hasConvert) {
      try {
        if (isAdaptiveForeground) {
          const innerSize = Math.round(size * 0.68);
          execFileSync(
            'convert',
            [
              sourceLogoPng,
              '-resize',
              `${innerSize}x${innerSize}`,
              '-gravity',
              'center',
              '-background',
              '#09090B',
              '-extent',
              `${size}x${size}`,
              destPath,
            ],
            { stdio: 'ignore' }
          );
        } else {
          execFileSync('convert', [sourceLogoPng, '-resize', `${size}x${size}`, destPath], {
            stdio: 'ignore',
          });
        }
        return;
      } catch {
        // Fallback to direct valid PNG copy
      }
    }
    fs.copyFileSync(sourceLogoPng, destPath);
  };

  const densities = [
    { dir: 'mipmap-mdpi', iconPx: 48, fgPx: 108 },
    { dir: 'mipmap-hdpi', iconPx: 72, fgPx: 162 },
    { dir: 'mipmap-xhdpi', iconPx: 96, fgPx: 216 },
    { dir: 'mipmap-xxhdpi', iconPx: 144, fgPx: 324 },
    { dir: 'mipmap-xxxhdpi', iconPx: 192, fgPx: 432 },
  ];

  for (const d of densities) {
    writeResizedPng(path.join(resDir, d.dir, 'ic_launcher.png'), d.iconPx, false);
    writeResizedPng(path.join(resDir, d.dir, 'ic_launcher_round.png'), d.iconPx, false);
    writeResizedPng(path.join(resDir, d.dir, 'ic_launcher_foreground.png'), d.fgPx, true);
  }
  console.log('Configured IsaiStream Android launcher icons');
}

// 3. Configure versionCode, versionName, and optional release signing in app/build.gradle
if (fs.existsSync(appBuildGradlePath)) {
  let gradle = fs.readFileSync(appBuildGradlePath, 'utf8');
  const runNum = Number.parseInt(process.env.GITHUB_RUN_NUMBER || '1', 10);
  const safeRunNum = Number.isFinite(runNum) && runNum > 0 ? runNum : 1;

  gradle = gradle.replace(/\bversionCode\s+\d+/, `versionCode ${safeRunNum}`);
  gradle = gradle.replace(/\bversionName\s+"[^"]*"/, `versionName "1.0.${safeRunNum}"`);

  const keystorePath = process.env.ANDROID_KEYSTORE_PATH;
  const keystorePassword = process.env.ANDROID_KEYSTORE_PASSWORD;
  const keyAlias = process.env.ANDROID_KEY_ALIAS;
  const keyPassword = process.env.ANDROID_KEY_PASSWORD;

  if (
    keystorePath &&
    keystorePassword &&
    keyAlias &&
    keyPassword &&
    fs.existsSync(keystorePath) &&
    !gradle.includes('signingConfigs')
  ) {
    const escapedPath = keystorePath.replace(/\\/g, '/').replace(/"/g, '\\"');
    const signingBlock = `    signingConfigs {
        release {
            storeFile file("${escapedPath}")
            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias System.getenv("ANDROID_KEY_ALIAS")
            keyPassword System.getenv("ANDROID_KEY_PASSWORD")
        }
    }
    buildTypes {`;

    gradle = gradle.replace(/\s*buildTypes\s*\{/, `\n${signingBlock}`);
    gradle = gradle.replace(
      /(release\s*\{[\s\S]*?minifyEnabled\s+\w+)/,
      '$1\n            signingConfig signingConfigs.release'
    );
    console.log('Configured release signing in app/build.gradle');
  }

  fs.writeFileSync(appBuildGradlePath, gradle, 'utf8');
  console.log(`Updated app/build.gradle (versionCode=${safeRunNum}, versionName=1.0.${safeRunNum})`);
}

// 4. Ensure gradlew is executable on Linux CI runners
if (fs.existsSync(gradlewPath)) {
  fs.chmodSync(gradlewPath, 0o755);
  console.log('Marked android/gradlew executable');
}

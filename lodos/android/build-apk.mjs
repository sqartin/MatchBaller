#!/usr/bin/env node
// Builds a signed, installable Android APK that wraps the web build (dist/) in a full-screen WebView.
//   node android/build-apk.mjs [--skip-web]        → release/LodosKorfezi-<version>.apk
//
// No Android SDK / Gradle needed. Tool chain (all from Maven Central, cached in ~/.lodos-android-tools):
//   aapt2 + framework resources  from org.apktool:apktool-lib (prebuilt AOSP binaries)
//   android-all (API 34)          compile classpath (org.robolectric:android-all)
//   dx                            com.jakewharton.android.repackaged:dalvik-dx  (class files → classes.dex)
//   apksig                        com.android.tools.build:apksig               (APK signature scheme v2)
// Signing key: android/signing/lodos-debug.p12 (generated on first run, NOT committed). Builds made with a
// different key cannot update an installed copy — uninstall first in that case.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const tools = process.env.LODOS_ANDROID_TOOLS || path.join(os.homedir(), '.lodos-android-tools');
const work = path.join(here, '.build');
const MIN_SDK = 24, TARGET_SDK = 34;
const MAVEN = 'https://repo1.maven.org/maven2';
const JARS = {
  apktool: 'org/apktool/apktool-lib/2.12.1/apktool-lib-2.12.1.jar',
  dx: 'com/jakewharton/android/repackaged/dalvik-dx/16.0.1/dalvik-dx-16.0.1.jar',
  apksig: 'com/android/tools/build/apksig/2.3.0/apksig-2.3.0.jar',
  android: 'org/robolectric/android-all/14-robolectric-10818077/android-all-14-robolectric-10818077.jar',
};
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
const java = (args, opts) => run('java', args, opts);
const jar = (k) => path.join(tools, path.basename(JARS[k]));

async function ensureTools() {
  await mkdir(tools, { recursive: true });
  for (const k of Object.keys(JARS)) {
    if (!existsSync(jar(k))) { console.log(`[apk] downloading ${path.basename(JARS[k])}`); run('curl', ['-sS', '-fL', '-m', '900', '-o', jar(k), `${MAVEN}/${JARS[k]}`]); }
  }
  if (!existsSync(path.join(tools, 'aapt2_64')) || !existsSync(path.join(tools, 'android-framework.jar'))) {
    run('unzip', ['-o', '-q', '-j', jar('apktool'), 'prebuilt/linux/aapt2_64', 'prebuilt/android-framework.jar', '-d', tools]);
    run('chmod', ['+x', path.join(tools, 'aapt2_64')]);
  }
}

const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const versionName = pkg.version;
// monotonically increasing: minutes since 2026-11-01
const versionCode = Math.max(1, Math.floor((Date.now() - Date.UTC(2026, 10, 1)) / 60000));

await ensureTools();
if (!process.argv.includes('--skip-web')) { console.log('[apk] building web bundle'); process.stdout.write(run('node', [path.join(root, 'build.mjs')])); }
await rm(work, { recursive: true, force: true });
const www = path.join(work, 'assets', 'www');
await mkdir(www, { recursive: true });
await cp(path.join(root, 'dist', 'index.html'), path.join(www, 'index.html'));
await cp(path.join(root, 'dist', 'game.js'), path.join(www, 'game.js'));
if (existsSync(path.join(root, 'dist', 'assets'))) await cp(path.join(root, 'dist', 'assets'), path.join(www, 'assets'), { recursive: true });

const aapt2 = path.join(tools, 'aapt2_64');
const framework = path.join(tools, 'android-framework.jar');
// 1. resources
run(aapt2, ['compile', '--dir', path.join(here, 'res'), '-o', path.join(work, 'res.zip')]);
await mkdir(path.join(work, 'gen'), { recursive: true });
run(aapt2, ['link', '-o', path.join(work, 'linked.apk'), '-I', framework, '--manifest', path.join(here, 'AndroidManifest.xml'),
  '-A', path.join(work, 'assets'), '--java', path.join(work, 'gen'),
  '--min-sdk-version', String(MIN_SDK), '--target-sdk-version', String(TARGET_SDK),
  '--version-code', String(versionCode), '--version-name', versionName, '--auto-add-overlay', path.join(work, 'res.zip')]);
// 2. java → class → dex
const classes = path.join(work, 'classes');
await mkdir(classes, { recursive: true });
java(['-version']);
run('javac', ['--release', '8', '-Xlint:-options', '-nowarn', '-cp', jar('android'), '-d', classes,
  path.join(here, 'src/com/lodos/korfezi/MainActivity.java'), path.join(work, 'gen/com/lodos/korfezi/R.java')]);
java(['-cp', jar('dx'), 'com.android.dx.command.Main', '--dex', `--min-sdk-version=${MIN_SDK}`, `--output=${path.join(work, 'classes.dex')}`, classes]);
// 3. merge + zipalign
process.stdout.write('[apk] ' + run('python3', [path.join(here, 'tools/align.py'), path.join(work, 'linked.apk'), path.join(work, 'classes.dex'), path.join(work, 'aligned.apk')]));
// 4. sign + verify
const ksDir = path.join(here, 'signing');
const ks = path.join(ksDir, 'lodos-debug.p12');
const PASS = 'lodosdebug';
if (!existsSync(ks)) {
  await mkdir(ksDir, { recursive: true });
  run('keytool', ['-genkeypair', '-keystore', ks, '-storetype', 'PKCS12', '-storepass', PASS, '-keypass', PASS, '-alias', 'lodos',
    '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10950', '-dname', 'CN=Lodos Korfezi Debug, O=Lodos, C=TR']);
  console.log('[apk] created signing key ' + ks);
}
const signDir = path.join(work, 'sign');
await mkdir(signDir, { recursive: true });
run('javac', ['-nowarn', '-cp', jar('apksig'), '-d', signDir, path.join(here, 'tools/Sign.java')]);
const outDir = path.join(root, 'release');
await mkdir(outDir, { recursive: true });
const out = path.join(outDir, `LodosKorfezi-${versionName}.apk`);
process.stdout.write('[apk] ' + java(['--add-exports', 'java.base/sun.security.x509=ALL-UNNAMED', '--add-exports', 'java.base/sun.security.pkcs=ALL-UNNAMED', '--add-exports', 'java.base/sun.security.util=ALL-UNNAMED', '-cp', `${jar('apksig')}${path.delimiter}${signDir}`, 'Sign', ks, PASS, 'lodos', path.join(work, 'aligned.apk'), out, String(MIN_SDK)]));
// 5. report
const badging = run(aapt2, ['dump', 'badging', out]).split('\n').filter((l) => /^(package|sdkVersion|targetSdkVersion|application-label:|launchable-activity|uses-permission)/.test(l));
console.log(badging.join('\n'));
console.log(`[apk] ${out}  ${((await stat(out)).size / 1024 / 1024).toFixed(2)} MB  versionCode ${versionCode}`);

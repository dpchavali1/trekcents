// Expo config plugin (CNG): adds the iOS "Share to MoniSplit" Share Extension target.
//
//  - target `MoniSplitShare` (app extension, bundle id <ios.bundleIdentifier>.ShareExtension),
//    embedded in the app, with its own Info.plist and entitlements
//  - NSExtensionActivationRule limited to: text, one web URL, one image (a dictionary rule, never
//    TRUEPREDICATE, so MoniSplit is not offered for files, contacts, etc.)
//  - App Group group.<ios.bundleIdentifier> on both the app and the extension; the id is also
//    written to Info.plist as `MoniSplitAppGroup` so no native code hardcodes it
//  - EAS appExtensions metadata so `eas build` provisions the extension's App ID and profile
//
// The extension links no CocoaPods, so the Podfile needs no change: the Podfile only integrates the
// app target, and the extension target is plain Swift (UIKit/SwiftUI/ImageIO).
// Nothing is edited by hand after prebuild; re-running `expo prebuild --clean` reproduces it all.
const fs = require('fs');
const path = require('path');
const plist = require('@expo/plist').default;
const { withDangerousMod, withEntitlementsPlist, withInfoPlist, withXcodeProject } = require('@expo/config-plugins');

const TARGET = 'MoniSplitShareExtension';
const SOURCE_DIR = path.join(__dirname, 'share-extension');
const SWIFT_FILES = ['ShareViewController.swift', 'ShareView.swift', 'ShareStore.swift'];
const { LANGUAGES, toStringsFile } = require('./share-extension/strings');
const STRINGS_FILE = 'Localizable.strings';
const GROUPS_KEY = 'com.apple.security.application-groups';

const q = (v) => `"${v}"`;

function identifiers(config) {
  const bundleId = config.ios && config.ios.bundleIdentifier;
  if (!bundleId) throw new Error('withMoniSplitShareExtension: set expo.ios.bundleIdentifier in app.json');
  return { bundleId, extensionBundleId: `${bundleId}.ShareExtension`, appGroup: `group.${bundleId}` };
}

function extensionInfoPlist(appGroup) {
  return {
    CFBundleDevelopmentRegion: '$(DEVELOPMENT_LANGUAGE)',
    CFBundleDisplayName: 'MoniSplit',
    CFBundleLocalizations: LANGUAGES,
    CFBundleExecutable: '$(EXECUTABLE_NAME)',
    CFBundleIdentifier: '$(PRODUCT_BUNDLE_IDENTIFIER)',
    CFBundleInfoDictionaryVersion: '6.0',
    CFBundleName: '$(PRODUCT_NAME)',
    CFBundlePackageType: '$(PRODUCT_BUNDLE_PACKAGE_TYPE)',
    CFBundleShortVersionString: '$(MARKETING_VERSION)',
    CFBundleVersion: '$(CURRENT_PROJECT_VERSION)',
    MoniSplitAppGroup: appGroup,
    NSExtension: {
      NSExtensionPointIdentifier: 'com.apple.share-services',
      NSExtensionPrincipalClass: 'ShareViewController',
      NSExtensionAttributes: {
        NSExtensionActivationRule: {
          NSExtensionActivationSupportsText: true,
          NSExtensionActivationSupportsWebURLWithMaxCount: 1,
          NSExtensionActivationSupportsImageWithMaxCount: 1,
        },
      },
    },
  };
}

const withShareEntitlementsAndInfo = (config, { appGroup }) => {
  config = withEntitlementsPlist(config, (c) => {
    const groups = new Set(c.modResults[GROUPS_KEY] || []);
    groups.add(appGroup);
    c.modResults[GROUPS_KEY] = [...groups];
    return c;
  });
  return withInfoPlist(config, (c) => {
    c.modResults.MoniSplitAppGroup = appGroup;
    return c;
  });
};

const withShareFiles = (config, { appGroup }) =>
  withDangerousMod(config, [
    'ios',
    (c) => {
      const dir = path.join(c.modRequest.platformProjectRoot, TARGET);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'Info.plist'), plist.build(extensionInfoPlist(appGroup)));
      fs.writeFileSync(path.join(dir, `${TARGET}.entitlements`), plist.build({ [GROUPS_KEY]: [appGroup] }));
      for (const lang of LANGUAGES) {
        const lproj = path.join(dir, `${lang}.lproj`);
        fs.mkdirSync(lproj, { recursive: true });
        fs.writeFileSync(path.join(lproj, STRINGS_FILE), toStringsFile(lang));
      }
      for (const f of SWIFT_FILES) fs.copyFileSync(path.join(SOURCE_DIR, f), path.join(dir, f));
      return c;
    },
  ]);

// Localizable.strings as a PBXVariantGroup (one file reference per language) in the extension's
// Resources phase. Built by hand: the xcode package's helpers only target the main app's phases.
function addLocalizedStrings(proj, extGroup, resourcesPhase) {
  const objects = proj.hash.project.objects;
  objects.PBXFileReference = objects.PBXFileReference || {};
  objects.PBXVariantGroup = objects.PBXVariantGroup || {};
  const children = LANGUAGES.map((lang) => {
    const uuid = proj.generateUuid();
    objects.PBXFileReference[uuid] = {
      isa: 'PBXFileReference',
      lastKnownFileType: 'text.plist.strings',
      name: lang,
      path: q(`${lang}.lproj/${STRINGS_FILE}`),
      sourceTree: q('<group>'),
    };
    objects.PBXFileReference[`${uuid}_comment`] = lang;
    return { value: uuid, comment: lang };
  });
  const variantId = proj.generateUuid();
  objects.PBXVariantGroup[variantId] = { isa: 'PBXVariantGroup', children, name: q(STRINGS_FILE), sourceTree: q('<group>') };
  objects.PBXVariantGroup[`${variantId}_comment`] = STRINGS_FILE;
  extGroup.pbxGroup.children.push({ value: variantId, comment: STRINGS_FILE });

  const buildFileId = proj.generateUuid();
  proj.pbxBuildFileSection()[buildFileId] = { isa: 'PBXBuildFile', fileRef: variantId, fileRef_comment: STRINGS_FILE };
  proj.pbxBuildFileSection()[`${buildFileId}_comment`] = `${STRINGS_FILE} in Resources`;
  resourcesPhase.files.push({ value: buildFileId, comment: `${STRINGS_FILE} in Resources` });

  const project = proj.pbxProjectSection()[proj.getFirstProject().uuid];
  project.knownRegions = project.knownRegions || [];
  for (const lang of LANGUAGES) if (!project.knownRegions.includes(lang)) project.knownRegions.push(lang);
}

const withShareTarget = (config, { extensionBundleId }) =>
  withXcodeProject(config, (c) => {
    const proj = c.modResults;
    if (proj.pbxTargetByName(TARGET)) return c; // already wired (prebuild without --clean)

    const mainConfigs = proj.pbxXCBuildConfigurationSection();
    const mainBuildSettings = Object.values(mainConfigs).find(
      (v) => v && v.buildSettings && v.buildSettings.PRODUCT_NAME && v.buildSettings.INFOPLIST_FILE && !String(v.buildSettings.PRODUCT_NAME).includes(TARGET),
    );
    const deployment = (mainBuildSettings && mainBuildSettings.IPHONEOS_DEPLOYMENT_TARGET) || '16.4';

    const extFiles = ['Info.plist', `${TARGET}.entitlements`, ...SWIFT_FILES];
    const group = proj.addPbxGroup(extFiles, TARGET, TARGET);
    const mainGroupId = proj.getFirstProject().firstProject.mainGroup;
    proj.addToPbxGroup(group.uuid, mainGroupId);

    // addPbxGroup also creates stray PBXBuildFile rows for non-source files; they belong to no phase.
    const children = new Set(group.pbxGroup.children.map((ch) => ch.value));
    const buildFiles = proj.pbxBuildFileSection();
    for (const key of Object.keys(buildFiles)) {
      const bf = buildFiles[key];
      const comment = buildFiles[`${key}_comment`] || '';
      if (bf && typeof bf === 'object' && children.has(bf.fileRef) && /(Info\.plist|\.entitlements) in /.test(comment)) {
        delete buildFiles[key];
        delete buildFiles[`${key}_comment`];
      }
    }

    const target = proj.addTarget(TARGET, 'app_extension', TARGET, extensionBundleId);
    // The Expo template has no dependency sections; addTargetDependency is a no-op without them.
    const objects = proj.hash.project.objects;
    objects.PBXTargetDependency = objects.PBXTargetDependency || {};
    objects.PBXContainerItemProxy = objects.PBXContainerItemProxy || {};
    proj.addTargetDependency(proj.getFirstTarget().uuid, [target.uuid]);
    proj.addBuildPhase(SWIFT_FILES, 'PBXSourcesBuildPhase', 'Sources', target.uuid);
    const resources = proj.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', target.uuid);
    addLocalizedStrings(proj, group, resources.buildPhase);
    proj.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid);

    const version = c.version || '1.0.0';
    const buildNumber = (c.ios && c.ios.buildNumber) || '1';
    const teamId = c.ios && c.ios.appleTeamId;
    for (const cfg of Object.values(mainConfigs)) {
      const s = cfg && cfg.buildSettings;
      if (!s || s.PRODUCT_NAME !== q(TARGET)) continue;
      s.INFOPLIST_FILE = q(`${TARGET}/Info.plist`);
      s.CODE_SIGN_ENTITLEMENTS = q(`${TARGET}/${TARGET}.entitlements`);
      s.PRODUCT_BUNDLE_IDENTIFIER = q(extensionBundleId);
      s.IPHONEOS_DEPLOYMENT_TARGET = deployment;
      s.SWIFT_VERSION = '5.0';
      s.TARGETED_DEVICE_FAMILY = q('1');
      s.MARKETING_VERSION = q(version);
      s.CURRENT_PROJECT_VERSION = q(buildNumber);
      s.CODE_SIGN_STYLE = 'Automatic';
      s.APPLICATION_EXTENSION_API_ONLY = 'YES';
      s.CLANG_ENABLE_MODULES = 'YES';
      s.GENERATE_INFOPLIST_FILE = 'NO';
      s.SDKROOT = 'iphoneos';
      s.SWIFT_EMIT_LOC_STRINGS = 'YES';
      if (cfg.name === 'Debug') s.SWIFT_OPTIMIZATION_LEVEL = q('-Onone');
      if (teamId) s.DEVELOPMENT_TEAM = teamId; // only when the project config names a team
    }
    return c;
  });

// EAS reads this to create the extension's App ID/provisioning profile with the right App Group.
const withEasExtensionMetadata = (config, { extensionBundleId, appGroup }) => {
  const extra = config.extra || {};
  const eas = extra.eas || {};
  const build = eas.build || {};
  const experimental = build.experimental || {};
  const ios = experimental.ios || {};
  const existing = (ios.appExtensions || []).filter((e) => e.targetName !== TARGET);
  config.extra = {
    ...extra,
    eas: {
      ...eas,
      build: {
        ...build,
        experimental: {
          ...experimental,
          ios: {
            ...ios,
            appExtensions: [
              ...existing,
              { targetName: TARGET, bundleIdentifier: extensionBundleId, entitlements: { [GROUPS_KEY]: [appGroup] } },
            ],
          },
        },
      },
    },
  };
  return config;
};

module.exports = function withMoniSplitShareExtension(config) {
  const ids = identifiers(config);
  config = withShareEntitlementsAndInfo(config, ids);
  config = withShareFiles(config, ids);
  config = withShareTarget(config, ids);
  config = withEasExtensionMetadata(config, ids);
  return config;
};
module.exports.TARGET = TARGET;
module.exports.extensionInfoPlist = extensionInfoPlist;

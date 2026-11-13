import 'package:flutter/services.dart';

/// Customer-visible release, shared by Android and iOS.
/// Android's monotonic versionCode is mapped separately by Gradle.
class ReleaseInfo {
  static const version = '1.0.4';
  static const build = 22;

  static Future<String> installedVersion() async {
    const channel = MethodChannel('openelf/release');
    try {
      return await channel.invokeMethod<String>('getVersion') ?? version;
    } on MissingPluginException {
      return version;
    } on PlatformException {
      return version;
    }
  }
}

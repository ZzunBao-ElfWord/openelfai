import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:openelf/pages/login_page.dart';
import 'package:openelf/theme.dart';

void main() {
  for (final dark in [false, true]) {
    testWidgets(
        'login brand is really clipped on ${dark ? 'dark' : 'light'} theme',
        (tester) async {
      AppColors.use(dark ? darkPalette : lightPalette);
      addTearDown(() => AppColors.use(darkPalette));
      await tester.pumpWidget(MaterialApp(
        theme: dark ? AppTheme.dark : AppTheme.light,
        home: const LoginPage(),
      ));
      await tester.pumpAndSettle();
      final logo = find.byWidgetPredicate((widget) =>
          widget is Image &&
          widget.image is AssetImage &&
          (widget.image as AssetImage).assetName ==
              'assets/brand/app_icon.png');
      expect(logo, findsOneWidget);
      final clip = find.ancestor(of: logo, matching: find.byType(ClipRRect));
      expect(clip, findsOneWidget);
      expect(tester.widget<ClipRRect>(clip).borderRadius,
          BorderRadius.circular(20));
      if (const bool.fromEnvironment('KOKO_CONNECTED_LOGIN')) {
        expect(find.text('使用 KOKO 空空账号登录'), findsOneWidget);
        expect(find.byType(TextField), findsNothing);
        await tester.ensureVisible(find.text('登录其他账号'));
        await tester.tap(find.text('登录其他账号'));
        await tester.pumpAndSettle();
        expect(find.byType(TextField), findsNWidgets(2));
        expect(find.text('使用 KOKO 空空账号登录'), findsNothing);
        await tester.tap(find.byIcon(Icons.arrow_back_ios_new));
        await tester.pumpAndSettle();
        expect(find.text('使用 KOKO 空空账号登录'), findsOneWidget);
      } else {
        expect(find.byType(TextField), findsNWidgets(2));
      }
      expect(tester.takeException(), isNull);
    },
        variant: TargetPlatformVariant(
            {TargetPlatform.android, TargetPlatform.iOS}));
  }
}

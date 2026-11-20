import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:openelf/compliance/consent_gate.dart';
import 'package:openelf/pages/privacy_policy_page.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  Future<void> pumpGate(WidgetTester tester, {String appLabel = 'APP'}) async {
    await tester.pumpWidget(MaterialApp(
      home: PrivacyConsentGate(child: Center(child: Text(appLabel))),
    ));
    await tester.pumpAndSettle();
  }

  testWidgets('首次启动弹出隐私授权弹窗，按钮明确区分同意与不同意', (tester) async {
    await pumpGate(tester);

    expect(find.text('隐私政策与用户协议'), findsOneWidget);
    expect(find.text('同意'), findsOneWidget);
    expect(find.text('不同意'), findsOneWidget);
    expect(find.text('《用户协议》'), findsOneWidget);
    expect(find.text('《隐私政策》'), findsOneWidget);
    // 未同意前不进入业务页面。
    expect(find.text('APP'), findsNothing);
    // 弹窗内需有实质说明，而不是空壳。
    expect(find.textContaining('我们遵循最小必要原则'), findsOneWidget);
    expect(find.textContaining('极光推送'), findsOneWidget);
  });

  testWidgets('弹窗内可直接打开协议全文并返回', (tester) async {
    await pumpGate(tester);

    await tester.tap(find.byKey(const ValueKey('consent-open-privacy')));
    await tester.pumpAndSettle();
    expect(find.byType(PrivacyPolicyPage), findsOneWidget);
    expect(find.text('隐私政策'), findsWidgets);

    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('隐私政策与用户协议'), findsOneWidget);
  });

  testWidgets('同意后进入应用并记住选择，下次启动不再弹窗', (tester) async {
    await pumpGate(tester);

    await tester.tap(find.byKey(const ValueKey('consent-accept')));
    await tester.pumpAndSettle();

    expect(find.text('APP'), findsOneWidget);
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getBool(PrivacyConsentGate.storageKey), isTrue);

    // 卸载后重新启动，读取已保存的同意状态。
    await tester.pumpWidget(const SizedBox());
    await tester.pump();
    await pumpGate(tester, appLabel: 'APP2');
    expect(find.text('APP2'), findsOneWidget);
    expect(find.text('隐私政策与用户协议'), findsNothing);
  });

  testWidgets('拒绝后不进入应用，可重新阅读协议', (tester) async {
    await pumpGate(tester);

    await tester.tap(find.byKey(const ValueKey('consent-decline')));
    await tester.pumpAndSettle();

    expect(find.text('APP'), findsNothing);
    expect(find.text('未同意隐私政策'), findsOneWidget);

    await tester.tap(find.text('重新阅读'));
    await tester.pumpAndSettle();
    expect(find.text('隐私政策与用户协议'), findsOneWidget);
  });
}

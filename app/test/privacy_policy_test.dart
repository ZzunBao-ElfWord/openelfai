import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:openelf/compliance/privacy_policy.dart';
import 'package:openelf/pages/privacy_policy_page.dart';

void main() {
  test('与官网 openelfai.com/privacy/ 保持一致', () {
    expect(PrivacyPolicy.sourceUrl, 'https://openelfai.com/privacy/');
    expect(PrivacyPolicy.updatedAt, '2026 年 11 月 19 日');
    final sections = [
      PrivacyPolicy.developerInformation,
      ...PrivacyPolicy.sections
    ];
    expect(sections.length, 11);
    final text = sections
        .map((s) => '${s.title}\n${s.paragraphs.join('\n')}')
        .join('\n');
    for (final required in [
      '厦门精灵跳动科技有限公司',
      '注册地址：厦门市集美区后溪镇兑英路15号304室之九',
      '统一社会信用代码：91350200MA8UR4PD2M',
      '极光推送',
      '抖音开放平台 SDK',
      'support@openelfai.com',
      '15 个工作日',
      '不满 14 周岁',
      '已完成的交易与依法需留存的记录除外',
    ]) {
      expect(text, contains(required));
    }
    expect(text, isNot(contains('正在编写中')));
  });

  testWidgets('无需登录和网络可读，能滚动到末尾', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: PrivacyPolicyPage()));
    expect(find.text('隐私政策'), findsOneWidget);
    expect(find.text(PrivacyPolicy.introduction), findsOneWidget);
    expect(find.byType(SelectionArea), findsOneWidget);

    // 开发者信息位于政策末尾，滚动后可见。
    final devHeader = find.text('开发者信息');
    await tester.ensureVisible(devHeader);
    await tester.pumpAndSettle();
    expect(devHeader.hitTestable(), findsOneWidget);
    for (final text in PrivacyPolicy.developerInformation.paragraphs) {
      expect(find.text(text).hitTestable(), findsOneWidget);
    }

    final scroll = tester.state<ScrollableState>(find.byType(Scrollable));
    scroll.position.jumpTo(scroll.position.maxScrollExtent);
    await tester.pumpAndSettle();
    expect(find.text('官网原文：https://openelfai.com/privacy/').hitTestable(),
        findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  test('登录前及设置隐私入口均打开真实政策页', () {
    expect(File('lib/pages/login_page.dart').readAsStringSync(),
        contains("ValueKey('login-open-privacy')"));
    final settings = File('lib/pages/settings_page.dart').readAsStringSync();
    expect(settings, contains('if (kind == PolicyKind.privacy)'));
    expect(settings, contains('const PrivacyPolicyPage()'));
  });
}

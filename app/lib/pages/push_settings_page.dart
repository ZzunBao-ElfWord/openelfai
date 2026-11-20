import 'package:flutter/material.dart';

import '../push/push_service.dart';
import '../theme.dart';
import '../widgets/common.dart';

class PushSettingsPage extends StatefulWidget {
  const PushSettingsPage({super.key});

  @override
  State<PushSettingsPage> createState() => _PushSettingsPageState();
}

class _PushSettingsPageState extends State<PushSettingsPage>
    with WidgetsBindingObserver {
  final _push = PushService.instance;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _push.refresh();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _push.refresh();
  }

  Future<void> _enable() async {
    final agreed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('开启消息通知'),
        content: const Text(
          '开启后，OpenElf 的消息提醒会显示在系统通知栏。'
          '为完成消息送达，需要使用设备标识、网络信息和通知权限。'
          '你可随时在此关闭，也可在系统设置中管理通知权限。',
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('暂不开启')),
          TextButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('同意并开启')),
        ],
      ),
    );
    if (agreed == true) await _push.enable();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: AppColors.bg,
        body: AppBackground(
          child: SafeArea(
            bottom: false,
            child: Column(
              children: [
                const SubPageHeader(title: '消息通知'),
                Expanded(
                  child: Material(
                    type: MaterialType.transparency,
                    child: AnimatedBuilder(
                      animation: _push,
                      builder: (context, _) => ListView(
                        padding: const EdgeInsets.fromLTRB(20, 4, 20, 24),
                        children: [
                          if (!_push.supported)
                            const Text('当前设备暂不支持消息推送。')
                          else ...[
                            SwitchListTile(
                              contentPadding: EdgeInsets.zero,
                              title: const Text('接收消息通知'),
                              value: _push.enabled,
                              onChanged: _push.busy
                                  ? null
                                  : (value) async {
                                      if (value) {
                                        await _enable();
                                      } else {
                                        await _push.disable();
                                      }
                                    },
                            ),
                            if (_push.busy) const LinearProgressIndicator(),
                            if (_push.bindingError != null)
                              Text(_push.bindingError!),
                            if (_push.error != null) ...[
                              Text(_push.error!),
                              TextButton(
                                  onPressed:
                                      _push.busy ? null : () => _push.enable(),
                                  child: const Text('重试')),
                            ],
                            if (_push.enabled) ...[
                              ListTile(
                                contentPadding: EdgeInsets.zero,
                                title: Text(_push.notificationsAllowed
                                    ? '系统通知权限已开启'
                                    : '系统通知权限未开启'),
                                trailing: TextButton(
                                    onPressed: _push.openSystemSettings,
                                    child: const Text('系统设置')),
                              ),
                              const SizedBox(height: 8),
                              Text(
                                _push.notificationsAllowed
                                    ? '消息提醒会显示在系统通知栏，点击通知可直接打开对应页面。'
                                    : '请在系统设置中允许通知，否则消息提醒无法显示在通知栏。',
                                style: TextStyle(
                                    fontSize: 13,
                                    height: 1.6,
                                    color: Theme.of(context)
                                        .colorScheme
                                        .onSurface
                                        .withValues(alpha: 0.6)),
                              ),
                            ],
                          ],
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      );
}

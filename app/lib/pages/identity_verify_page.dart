import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../compliance/identity_verification.dart';
import '../state/app_state.dart';
import '../theme.dart';
import '../widgets/common.dart';

/// 实名认证：上传身份证 + 姓名/证件号核验。
///
/// 这是「本人形象」创建线的唯一图片入口——产品不开放任意照片上传，
/// 身份证照片仅用于核验本人身份，并作为本人形象生成的授权来源。
class IdentityVerifyPage extends StatefulWidget {
  const IdentityVerifyPage({super.key});

  @override
  State<IdentityVerifyPage> createState() => _IdentityVerifyPageState();
}

class _IdentityVerifyPageState extends State<IdentityVerifyPage> {
  final _picker = ImagePicker();
  final _nameCtrl = TextEditingController();
  final _idCtrl = TextEditingController();

  String? _frontPath;
  String? _backPath;
  Uint8List? _frontBytes;
  Uint8List? _backBytes;
  bool _authorized = false;
  bool _portraitAuthorized = false;
  bool _editingAuthorization = false;
  bool _submitting = false;

  @override
  void dispose() {
    _nameCtrl.dispose();
    _idCtrl.dispose();
    super.dispose();
  }

  void _toast(String text) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
  }

  Future<void> _pick(bool front) async {
    try {
      // 仅从相册选择身份证照片；不提供「任意照片上传」入口。
      final file = await _picker.pickImage(
        source: ImageSource.gallery,
        maxWidth: 1600,
        maxHeight: 1600,
        imageQuality: 80,
      );
      if (file == null || !mounted) return;
      // 读字节做预览，Web（blob 路径）与原生（文件路径）均可显示。
      final bytes = await file.readAsBytes();
      if (!mounted) return;
      setState(() {
        if (front) {
          _frontPath = file.path;
          _frontBytes = bytes;
        } else {
          _backPath = file.path;
          _backBytes = bytes;
        }
      });
    } catch (_) {
      if (!mounted) return;
      _toast('无法打开相册，请检查权限后重试');
    }
  }

  Future<void> _submit() async {
    if (_submitting) return;
    if (_frontPath == null || _frontBytes == null) {
      _toast('请上传身份证人像面');
      return;
    }
    if (_backPath == null || _backBytes == null) {
      _toast('请上传身份证国徽面');
      return;
    }
    // 服务端与阿里云均限制单张 2MB，超限直接拦在本地，避免白跑一次核验。
    const maxBytes = 2 * 1024 * 1024;
    if (_frontBytes!.lengthInBytes > maxBytes) {
      _toast('身份证人像面超过 2MB，请重新拍摄');
      return;
    }
    if (_backBytes!.lengthInBytes > maxBytes) {
      _toast('身份证国徽面超过 2MB，请重新拍摄');
      return;
    }
    if (!_authorized) {
      _toast('请先勾选授权声明');
      return;
    }
    setState(() => _submitting = true);
    final error = await AppState.instance.submitIdentityVerification(
      identityConsent: _authorized,
      portraitConsent: _portraitAuthorized,
      realName: _nameCtrl.text,
      idNumber: _idCtrl.text,
      frontImagePath: _frontPath!,
      backImagePath: _backPath!,
      frontImageBase64: base64Encode(_frontBytes!),
      backImageBase64: base64Encode(_backBytes!),
    );
    if (!mounted) return;
    setState(() => _submitting = false);
    if (error != null) {
      _toast(error);
      return;
    }
    final identity = AppState.instance.identity;
    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (dctx) => AlertDialog(
        backgroundColor: AppColors.surface,
        title: Text('实名认证完成', style: TextStyle(color: AppColors.text)),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(Icons.verified_user, size: 18, color: AppColors.ok),
                const SizedBox(width: 8),
                Text('${identity?.maskedName ?? ''} · 已核验',
                    style: TextStyle(fontSize: 13, color: AppColors.text)),
              ],
            ),
            const SizedBox(height: 8),
            Text('证件号 ${identity?.maskedIdNumber ?? ''}',
                style: TextStyle(fontSize: 11, color: AppColors.textMuted)),
            const SizedBox(height: 4),
            Text('完整证件信息未在本地留存。',
                style: TextStyle(fontSize: 11, color: AppColors.textMuted)),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dctx).pop(),
            child: Text('完成', style: TextStyle(color: AppColors.cyan)),
          ),
        ],
      ),
    );
    if (!mounted) return;
    Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.bg,
      body: AppBackground(
        child: SafeArea(
          bottom: false,
          child: AnimatedBuilder(
            animation: AppState.instance,
            builder: (context, _) {
              final identity = AppState.instance.identity;
              final verified = (identity?.verified ?? false) && !_editingAuthorization;
              return Column(
                children: [
                  _header(context, verified),
                  Expanded(
                    child: SingleChildScrollView(
                      padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
                      child:
                          verified ? _verifiedCard(identity!) : _form(identity),
                    ),
                  ),
                  if (!verified) _footer(identity),
                ],
              );
            },
          ),
        ),
      ),
    );
  }

  Widget _header(BuildContext context, bool verified) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 6, 14, 6),
      child: Row(
        children: [
          IconButton(
            onPressed: () => Navigator.of(context).maybePop(),
            icon: Icon(Icons.arrow_back_ios_new,
                size: 18, color: AppColors.textSub),
            tooltip: '返回',
          ),
          const Spacer(),
          Text('实名认证',
              style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                  color: AppColors.text)),
          const Spacer(),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
            decoration: BoxDecoration(
              color: verified
                  ? AppColors.ok.withOpacity(0.12)
                  : AppColors.surfaceAlt,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(
                  color: verified
                      ? AppColors.ok.withOpacity(0.4)
                      : AppColors.stroke),
            ),
            child: Text(verified ? '已认证' : '未认证',
                style: TextStyle(
                    fontSize: 10,
                    color: verified ? AppColors.ok : AppColors.textSub)),
          ),
        ],
      ),
    );
  }

  // —— 已认证态 ——

  Widget _verifiedCard(IdentityVerification identity) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: double.infinity,
          padding: const EdgeInsets.all(18),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(18),
            gradient: AppColors.brandGradientSoft,
            border: Border.all(color: AppColors.stroke),
          ),
          child: Column(
            children: [
              Container(
                width: 54,
                height: 54,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  gradient: AppColors.brandGradient,
                ),
                alignment: Alignment.center,
                child: Icon(Icons.verified_user,
                    size: 25, color: AppColors.onBrand),
              ),
              const SizedBox(height: 12),
              Text(identity.maskedName,
                  style: TextStyle(
                      fontSize: 17,
                      fontWeight: FontWeight.w700,
                      color: AppColors.text)),
              const SizedBox(height: 4),
              Text(identity.maskedIdNumber,
                  style: TextStyle(
                      fontSize: 11.5,
                      color: AppColors.textMuted,
                      fontFamily: 'monospace')),
              const SizedBox(height: 10),
              Text(
                  '核验时间 ${_formatTime(identity.verifiedAt)} · ${_providerLabel(identity.provider)}',
                  style: TextStyle(fontSize: 10.5, color: AppColors.textMuted)),
            ],
          ),
        ),
        const SizedBox(height: 16),
        _noteRow(Icons.badge_outlined, '只有另行授权后，人像面才会加密留存并用于本人形象生成；旧版合并授权需重新确认。'),
        _noteRow(Icons.lock_outline, '国徽面、完整证件号与姓名不落库，仅保留脱敏结果。'),
        _noteRow(Icons.sync_alt, '本人证件照与人像生成授权不随 AI 转赠转移。'),
        TextButton(
          onPressed: () => setState(() {
            _authorized = false;
            _portraitAuthorized = false;
            _editingAuthorization = true;
          }),
          child: const Text('重新核验并设置本人形象授权'),
        ),
        const SizedBox(height: 12),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: _confirmDeletePortrait,
            icon: Icon(Icons.delete_outline,
                size: 16, color: AppColors.textMuted),
            label: Text('删除已留存的人像面',
                style:
                    TextStyle(fontSize: 12, color: AppColors.textMuted)),
          ),
        ),
      ],
    );
  }

  /// 删除服务端留存的人像面：认证结果保留，之后生成不再以本人照片作参考。
  Future<void> _confirmDeletePortrait() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('删除已留存的人像面？'),
        content: const Text('删除后，新生成的「本人形象」将不再以你的证件照作参考；实名认证状态不受影响。'),
        actions: [
          TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('取消')),
          TextButton(
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('删除')),
        ],
      ),
    );
    if (ok != true) return;
    final error = await AppState.instance.deleteIdentityPortrait();
    if (!mounted) return;
    _toast(error ?? '已删除留存的人像面');
  }

  // —— 认证表单 ——

  Widget _form(IdentityVerification? identity) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: AppColors.stroke),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(Icons.shield_outlined, size: 18, color: AppColors.cyan),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  '实名核验用于身份确认、铸造及提现等功能。本人形象生成另行授权，不勾选也可完成实名核验。',
                  style: TextStyle(
                      fontSize: 11, height: 1.6, color: AppColors.textSub),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 18),
        Text('身份证照片',
            style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: AppColors.text)),
        const SizedBox(height: 4),
        Text('仅支持从相册选择证件照片，照片不会公开展示。',
            style: TextStyle(fontSize: 10.5, color: AppColors.textMuted)),
        const SizedBox(height: 10),
        Row(
          children: [
            Expanded(
              child: _photoSlot(
                label: '人像面',
                bytes: _frontBytes,
                onTap: () => _pick(true),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: _photoSlot(
                label: '国徽面',
                bytes: _backBytes,
                onTap: () => _pick(false),
              ),
            ),
          ],
        ),
        const SizedBox(height: 20),
        _field(
          label: '姓名',
          hint: '与身份证上的姓名一致',
          controller: _nameCtrl,
          maxLength: 20,
        ),
        _field(
          label: '身份证号',
          hint: '18 位，最后一位可为 X',
          controller: _idCtrl,
          maxLength: 18,
          upperCase: true,
        ),
        const SizedBox(height: 4),
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Checkbox(
              value: _authorized,
              onChanged: (v) => setState(() => _authorized = v ?? false),
              activeColor: AppColors.cyan,
              checkColor: AppColors.onBrand,
              materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
              visualDensity: VisualDensity.compact,
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.only(top: 8, right: 4),
                child: Text(
                  '【实名核验授权】我单独同意 OpenElf 处理身份证照片、姓名与证件号码，并委托阿里云完成 OCR 与二要素核验。仅保留脱敏核验结果；本授权不包含人像留存及 AI 形象生成。',
                  style: TextStyle(
                      fontSize: 10.5, height: 1.55, color: AppColors.textSub),
                ),
              ),
            ),
          ],
        ),
        CheckboxListTile(
          contentPadding: EdgeInsets.zero,
          value: _portraitAuthorized,
          onChanged: _submitting ? null : (v) => setState(() => _portraitAuthorized = v ?? false),
          title: const Text('本人形象生成授权（可选）'),
          subtitle: const Text('我另行同意 OpenElf 加密留存身份证人像面，并提供给火山方舟图片模型生成本人 AI 形象。可随时删除，注销时同步删除。不勾选不影响实名核验。'),
          controlAffinity: ListTileControlAffinity.leading,
        ),
        const SizedBox(height: 10),
        Text(
          '核验由阿里云实人认证在服务端完成：先读取证件正反面信息，再与公安权威源比对；仅在另行勾选生成授权时加密留存人像面，否则证件照片不留存。',
          style:
              TextStyle(fontSize: 10, height: 1.5, color: AppColors.textMuted),
        ),
      ],
    );
  }

  Widget _photoSlot({
    required String label,
    required Uint8List? bytes,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(14),
      child: Container(
        height: 104,
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(
              color: bytes == null ? AppColors.stroke : AppColors.cyan),
        ),
        clipBehavior: Clip.antiAlias,
        child: bytes == null
            ? Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(Icons.add_a_photo_outlined,
                      size: 22, color: AppColors.textMuted),
                  const SizedBox(height: 6),
                  Text(label,
                      style:
                          TextStyle(fontSize: 11.5, color: AppColors.textSub)),
                  const SizedBox(height: 2),
                  Text('点击上传',
                      style:
                          TextStyle(fontSize: 10, color: AppColors.textMuted)),
                ],
              )
            : Stack(
                fit: StackFit.expand,
                children: [
                  Image.memory(bytes, fit: BoxFit.cover),
                  Positioned(
                    left: 8,
                    bottom: 8,
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 7, vertical: 3),
                      decoration: BoxDecoration(
                        color: Colors.black.withOpacity(0.55),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Text('$label · 已上传',
                          style: const TextStyle(
                              fontSize: 9.5, color: Colors.white)),
                    ),
                  ),
                ],
              ),
      ),
    );
  }

  Widget _field({
    required String label,
    required String hint,
    required TextEditingController controller,
    int? maxLength,
    bool upperCase = false,
  }) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label,
              style: TextStyle(fontSize: 11, color: AppColors.textMuted)),
          const SizedBox(height: 6),
          TextField(
            controller: controller,
            maxLength: maxLength,
            maxLines: 1,
            textCapitalization: upperCase
                ? TextCapitalization.characters
                : TextCapitalization.none,
            style: TextStyle(fontSize: 13, color: AppColors.text),
            decoration: InputDecoration(
              counterText: '',
              hintText: hint,
              hintStyle: TextStyle(fontSize: 12.5, color: AppColors.textFaint),
              filled: true,
              fillColor: AppColors.surface,
              contentPadding:
                  const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: BorderSide(color: AppColors.stroke),
              ),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: BorderSide(color: AppColors.stroke),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _footer(IdentityVerification? identity) {
    final enabled = !_submitting;
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 6, 20, 12),
        child: SizedBox(
          width: double.infinity,
          height: 48,
          child: FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: enabled ? AppColors.cyan : AppColors.surfaceHigh,
              foregroundColor:
                  enabled ? AppColors.onBrand : AppColors.textFaint,
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14)),
            ),
            onPressed: enabled ? _submit : null,
            child: Text(_submitting ? '核验中…' : '提交核验',
                style:
                    const TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
          ),
        ),
      ),
    );
  }

  Widget _noteRow(IconData icon, String text) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 14, color: AppColors.textMuted),
          const SizedBox(width: 8),
          Expanded(
            child: Text(text,
                style: TextStyle(
                    fontSize: 10.5, height: 1.55, color: AppColors.textSub)),
          ),
        ],
      ),
    );
  }

  static String _providerLabel(String provider) {
    switch (provider) {
      case 'aliyun_id2meta_ocr':
        return '阿里云实人认证（证件识别 + 权威源核验）';
      case 'aliyun_id2meta':
        return '阿里云实人认证（权威源二要素核验）';
      case 'server_checksum':
        return '服务端格式校验';
      case 'local_stub':
        return '本地校验';
      default:
        return provider;
    }
  }

  static String _formatTime(DateTime time) {
    String two(int v) => v.toString().padLeft(2, '0');
    return '${time.year}-${two(time.month)}-${two(time.day)} '
        '${two(time.hour)}:${two(time.minute)}';
  }
}

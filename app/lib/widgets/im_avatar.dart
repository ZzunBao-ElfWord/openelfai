import 'package:flutter/material.dart';

import '../config/api_config.dart';
import '../theme.dart';

/// IM 头像：AI 与人共用，群聊显示群图标。
/// 服务端给的是相对路径时用 [ApiConfig.resolveAssetUrl] 补全。
class ImAvatar extends StatelessWidget {
  final String name;
  final String? avatarUrl;
  final double size;
  final bool group;

  const ImAvatar({
    super.key,
    required this.name,
    this.avatarUrl,
    this.size = 48,
    this.group = false,
  });

  @override
  Widget build(BuildContext context) {
    final url = ApiConfig.resolveAssetUrl(avatarUrl);
    final initial = name.trim().isEmpty ? '?' : name.trim().substring(0, 1);
    return ClipOval(
      child: Container(
        width: size,
        height: size,
        color: AppColors.surfaceHigh,
        alignment: Alignment.center,
        child: url == null
            ? (group
                ? Icon(Icons.groups_rounded, size: size * 0.5, color: AppColors.textSub)
                : Text(
                    initial,
                    style: TextStyle(
                      fontSize: size * 0.4,
                      fontWeight: FontWeight.w700,
                      color: AppColors.textSub,
                    ),
                  ))
            : Image.network(
                url,
                width: size,
                height: size,
                fit: BoxFit.cover,
                errorBuilder: (_, __, ___) => Center(
                  child: Text(
                    initial,
                    style: TextStyle(
                      fontSize: size * 0.4,
                      fontWeight: FontWeight.w700,
                      color: AppColors.textSub,
                    ),
                  ),
                ),
              ),
      ),
    );
  }
}

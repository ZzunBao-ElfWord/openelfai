import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../models/elf.dart';

/// AI 的平面形象规格。
///
/// 形象不依赖美术资源：由 AI 的唯一身份哈希出配色、发型、服饰，
/// 出生即固定，同一只 AI 永远得到同一套。
class FigureSpec {
  final int seed;

  /// 肤色与暗部（脖子、腿、鞋等）。
  final Color skin;
  final Color skinShade;

  /// 主发色与暗部。
  final Color hair;
  final Color hairShade;

  /// 主服饰色与暗部。
  final Color outfit;
  final Color outfitShade;

  /// 点缀色（发带、扣子等）。
  final Color accent;

  /// 瞳色。
  final Color eye;

  /// 调色板下标，用于导出可读的 PFP 属性。
  final int skinIndex;
  final int hairIndex;
  final int outfitIndex;
  final int eyeIndex;

  /// 0 短发 / 1 双马尾 / 2 长发 / 3 丸子头。
  final int hairStyle;

  /// 0 卫衣 / 1 背带裤 / 2 斗篷。
  final int outfitStyle;

  const FigureSpec({
    required this.seed,
    required this.skin,
    required this.skinShade,
    required this.hair,
    required this.hairShade,
    required this.outfit,
    required this.outfitShade,
    required this.accent,
    required this.eye,
    required this.skinIndex,
    required this.hairIndex,
    required this.outfitIndex,
    required this.eyeIndex,
    required this.hairStyle,
    required this.outfitStyle,
  });

  /// 按身份生成形象。同一 identity 永远得到同一规格。
  factory FigureSpec.fromIdentity(String identity) {
    final h = _fnv1a(identity.trim().isEmpty ? 'openelf' : identity);
    final skinIndex = (h >> 0) % _skins.length;
    final hairIndex = (h >> 4) % _hairs.length;
    final outfitIndex = (h >> 9) % _outfits.length;
    final accentIndex = (h >> 14) % _accents.length;
    final eyeIndex = (h >> 19) % _eyes.length;
    final skin = Color(_skins[skinIndex]);
    final hair = Color(_hairs[hairIndex]);
    final outfit = Color(_outfits[outfitIndex]);

    return FigureSpec(
      seed: h,
      skin: skin,
      skinShade: _shade(skin, 0.12),
      hair: hair,
      hairShade: _shade(hair, 0.22),
      outfit: outfit,
      outfitShade: _shade(outfit, 0.26),
      accent: Color(_accents[accentIndex]),
      eye: Color(_eyes[eyeIndex]),
      skinIndex: skinIndex,
      hairIndex: hairIndex,
      outfitIndex: outfitIndex,
      eyeIndex: eyeIndex,
      hairStyle: (h >> 3) % 4,
      outfitStyle: (h >> 11) % 3,
    );
  }

  /// 形象属性：对齐 PFP 的 trait 列表（类型 + 取值）。
  List<FigureTrait> get traits => [
        FigureTrait('发型', _hairStyleNames[hairStyle]),
        FigureTrait('发色', _hairColorNames[hairIndex]),
        FigureTrait('服饰', _outfitStyleNames[outfitStyle]),
        FigureTrait('服饰色', _outfitColorNames[outfitIndex]),
        FigureTrait('瞳色', _eyeNames[eyeIndex]),
        FigureTrait('肤色', _skinNames[skinIndex]),
      ];

  static const _hairStyleNames = ['短发', '双马尾', '长发', '丸子头'];
  static const _hairColorNames = [
    '墨黑',
    '栗棕',
    '枫棕',
    '焦糖',
    '亚麻',
    '雾灰',
    '靛蓝',
    '莓粉',
  ];
  static const _outfitStyleNames = ['卫衣', '背带裤', '斗篷'];
  static const _outfitColorNames = [
    '湖蓝',
    '松绿',
    '雾紫',
    '暖橙',
    '深墨',
    '玫红',
    '森绿',
    '姜黄',
  ];
  static const _eyeNames = ['墨瞳', '海蓝', '紫瞳', '森绿', '琥珀'];
  static const _skinNames = ['冷白', '暖白', '蜜色', '小麦', '深棕'];

  static const _skins = <int>[
    0xFFFFE2C8,
    0xFFF7CBA6,
    0xFFE8B183,
    0xFFCE9165,
    0xFFA8714C,
  ];
  static const _hairs = <int>[
    0xFF2E2A36,
    0xFF4A3A2E,
    0xFF7B4A2B,
    0xFFC17A33,
    0xFFE8C87A,
    0xFF9AA7B8,
    0xFF4E5FD8,
    0xFFD9739A,
  ];
  static const _outfits = <int>[
    0xFF3B82F6,
    0xFF22A79A,
    0xFF7C5CE0,
    0xFFE0663C,
    0xFF33405A,
    0xFFD64A7A,
    0xFF3DA35D,
    0xFFC9A227,
  ];
  static const _accents = <int>[
    0xFF64BAF7,
    0xFFFFB454,
    0xFF3DDC97,
    0xFFFF6B9D,
    0xFFB78CFF,
    0xFF7BE0D0,
  ];
  static const _eyes = <int>[
    0xFF2B3444,
    0xFF3A5C8C,
    0xFF5A3E7A,
    0xFF2F5A46,
    0xFF7A4B2E,
  ];

  static Color _shade(Color c, double amount) =>
      Color.alphaBlend(Colors.black.withOpacity(amount), c);

  /// FNV-1a 32 位哈希，保证跨端、跨次启动结果一致。
  static int _fnv1a(String text) {
    var hash = 0x811c9dc5;
    for (final unit in text.codeUnits) {
      hash ^= unit;
      hash = (hash * 0x01000193) & 0xFFFFFFFF;
    }
    return hash;
  }
}

/// PFP 属性（对应 OpenSea 的 trait：类型 + 取值）。
class FigureTrait {
  final String type;
  final String value;

  const FigureTrait(this.type, this.value);
}

/// 创建页的预生成形象：铸造前还没有唯一编号，先按名称给一版草案。
String elfFigureIdentity(String name) {
  final normalized = name.trim();
  return normalized.isEmpty ? '新 AI' : normalized;
}

/// PFP 形象身份：出生即固定，按链上唯一编号派生。
/// 优先 tokenId，其次 serial，最后名称（无链上编号的老数据兜底）。
String elfPfpIdentity(Elf elf) {
  if (elf.tokenId != null) return 'token#${elf.tokenId}';
  final serial = elf.serial.trim();
  if (serial.isNotEmpty) return 'serial:$serial';
  return elfFigureIdentity(elf.name);
}

/// 可缩放的扁平 Q 版形象。眨眼与呼吸由内部动画驱动。
class ElfFigure extends StatefulWidget {
  const ElfFigure({
    super.key,
    required this.identity,
    this.height = 96,
    this.thinking = false,
    this.sleeping = false,
    this.animate = true,
  });

  /// 形象身份（PFP 唯一编号），决定这一套配色与造型。
  final String identity;

  final double height;

  /// 思考中：眼睛变为专注的细线。
  final bool thinking;

  /// 睡觉中：闭眼。
  final bool sleeping;

  final bool animate;

  @override
  State<ElfFigure> createState() => _ElfFigureState();
}

class _ElfFigureState extends State<ElfFigure>
    with SingleTickerProviderStateMixin {
  static const double _ratio = 100 / 124;

  /// 列表头像不需要动画，此时不创建控制器，避免长列表里空转。
  AnimationController? _controller;

  static const Duration _period = Duration(milliseconds: 4200);

  @override
  void initState() {
    super.initState();
    if (widget.animate) {
      _controller = AnimationController(vsync: this, duration: _period)
        ..repeat();
    }
  }

  @override
  void didUpdateWidget(covariant ElfFigure oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.animate && _controller == null) {
      // didUpdateWidget 之后必定重建，直接赋值即可。
      _controller = AnimationController(vsync: this, duration: _period)..repeat();
    } else if (!widget.animate && _controller != null) {
      final controller = _controller;
      _controller = null;
      controller?.dispose();
    }
  }

  @override
  void dispose() {
    _controller?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final spec = FigureSpec.fromIdentity(widget.identity);
    final width = widget.height * _ratio;

    Widget paint(double t) => CustomPaint(
          size: Size(width, widget.height),
          painter: _FigurePainter(
            spec: spec,
            t: t,
            thinking: widget.thinking,
            sleeping: widget.sleeping,
          ),
        );

    final controller = _controller;
    return Semantics(
      label: 'AI 形象',
      image: true,
      child: RepaintBoundary(
        child: controller == null
            ? paint(0)
            : AnimatedBuilder(
                animation: controller,
                builder: (context, _) => paint(controller.value),
              ),
      ),
    );
  }
}

class _FigurePainter extends CustomPainter {
  _FigurePainter({
    required this.spec,
    required this.t,
    required this.thinking,
    required this.sleeping,
  });

  final FigureSpec spec;
  final double t;
  final bool thinking;
  final bool sleeping;

  static const _ink = Color(0xFF2A2F3A);

  static Color _shade(Color c, double amount) =>
      Color.alphaBlend(Colors.black.withValues(alpha: amount), c);

  @override
  void paint(Canvas canvas, Size size) {
    canvas.save();
    canvas.scale(size.width / 100, size.height / 124);
    // 呼吸：整体极轻微起伏，避免形象像贴纸一样死板。
    canvas.translate(0, -0.9 * math.sin(t * 2 * math.pi));

    _paintShadow(canvas);
    _paintLegs(canvas);
    _paintHairBack(canvas);
    _paintBody(canvas);
    _paintArms(canvas);
    _paintNeck(canvas);
    _paintHead(canvas);
    _paintHairFront(canvas);
    _paintFace(canvas);

    canvas.restore();
  }

  // —— 基础形体 ——

  void _paintShadow(Canvas c) {
    c.drawOval(
      Rect.fromCenter(center: const Offset(50, 117), width: 54, height: 8),
      Paint()..color = const Color(0x1F000000),
    );
  }

  void _paintLegs(Canvas c) {
    final trouser = Paint()..color = spec.outfitShade;
    c.drawRRect(
      RRect.fromRectAndRadius(
          Rect.fromLTWH(38.5, 96, 9.5, 17), const Radius.circular(4.5)),
      trouser,
    );
    c.drawRRect(
      RRect.fromRectAndRadius(
          Rect.fromLTWH(52, 96, 9.5, 17), const Radius.circular(4.5)),
      trouser,
    );
    final shoe = Paint()..color = _shade(_ink, 0.05);
    c.drawRRect(
      RRect.fromRectAndRadius(
          Rect.fromLTWH(36.5, 109, 13, 7.5), const Radius.circular(3.5)),
      shoe,
    );
    c.drawRRect(
      RRect.fromRectAndRadius(
          Rect.fromLTWH(50.5, 109, 13, 7.5), const Radius.circular(3.5)),
      shoe,
    );
  }

  void _paintHairBack(Canvas c) {
    final paint = Paint()..color = spec.hairShade;
    if (spec.hairStyle == 2) {
      // 长发：从头顶垂到腰后。
      c.drawRRect(
        RRect.fromRectAndRadius(
            Rect.fromLTWH(28, 22, 44, 74), const Radius.circular(21)),
        paint,
      );
      return;
    }
    c.drawCircle(const Offset(50, 39), 25, paint);
  }

  void _paintBody(Canvas c) {
    final paint = Paint()..color = spec.outfit;
    if (spec.outfitStyle == 2) {
      // 斗篷：下摆外扩。
      final path = Path()
        ..moveTo(37, 62)
        ..lineTo(63, 62)
        ..lineTo(73, 108)
        ..quadraticBezierTo(50, 113, 27, 108)
        ..close();
      c.drawPath(path, paint);
      c.drawOval(
        Rect.fromCenter(center: const Offset(50, 64), width: 34, height: 12),
        Paint()..color = spec.outfitShade,
      );
      c.drawCircle(const Offset(50, 66), 2.6, Paint()..color = spec.accent);
      return;
    }

    c.drawRRect(
      RRect.fromRectAndRadius(
          const Rect.fromLTWH(30, 62, 40, 46), const Radius.circular(16)),
      paint,
    );

    if (spec.outfitStyle == 0) {
      // 卫衣：帽子与抽绳。
      c.drawOval(
        Rect.fromCenter(center: const Offset(50, 65), width: 32, height: 14),
        Paint()..color = spec.outfitShade,
      );
      final cord = Paint()
        ..color = spec.accent
        ..strokeWidth = 1.6
        ..strokeCap = StrokeCap.round
        ..style = PaintingStyle.stroke;
      c.drawLine(const Offset(46, 68), const Offset(46, 78), cord);
      c.drawLine(const Offset(54, 68), const Offset(54, 78), cord);
      c.drawCircle(const Offset(46, 79.5), 1.8, Paint()..color = spec.accent);
      c.drawCircle(const Offset(54, 79.5), 1.8, Paint()..color = spec.accent);
      // 口袋
      c.drawRRect(
        RRect.fromRectAndRadius(
            const Rect.fromLTWH(39, 86, 22, 11), const Radius.circular(5)),
        Paint()..color = spec.outfitShade.withOpacity(0.55),
      );
    } else {
      // 背带裤：两条肩带 + 扣子。
      final strap = Paint()..color = spec.outfitShade;
      c.drawRRect(
        RRect.fromRectAndRadius(
            const Rect.fromLTWH(40, 62, 5.5, 20), const Radius.circular(2.5)),
        strap,
      );
      c.drawRRect(
        RRect.fromRectAndRadius(
            const Rect.fromLTWH(54.5, 62, 5.5, 20), const Radius.circular(2.5)),
        strap,
      );
      final button = Paint()..color = spec.accent;
      c.drawCircle(const Offset(42.7, 83), 2.2, button);
      c.drawCircle(const Offset(57.3, 83), 2.2, button);
      c.drawRRect(
        RRect.fromRectAndRadius(
            const Rect.fromLTWH(35, 84, 30, 12), const Radius.circular(4)),
        Paint()..color = spec.outfitShade.withOpacity(0.5),
      );
    }
  }

  void _paintArms(Canvas c) {
    final sleeve = Paint()..color = spec.outfit;
    c.drawRRect(
      RRect.fromRectAndRadius(
          const Rect.fromLTWH(24, 66, 9, 28), const Radius.circular(4.5)),
      sleeve,
    );
    c.drawRRect(
      RRect.fromRectAndRadius(
          const Rect.fromLTWH(67, 66, 9, 28), const Radius.circular(4.5)),
      sleeve,
    );
    final hand = Paint()..color = spec.skin;
    c.drawCircle(const Offset(28.5, 96), 4.6, hand);
    c.drawCircle(const Offset(71.5, 96), 4.6, hand);
  }

  void _paintNeck(Canvas c) {
    c.drawRRect(
      RRect.fromRectAndRadius(
          const Rect.fromLTWH(45, 53, 10, 12), const Radius.circular(4)),
      Paint()..color = spec.skinShade,
    );
  }

  void _paintHead(Canvas c) {
    c.drawCircle(const Offset(50, 40), 22.5, Paint()..color = spec.skin);
  }

  void _paintHairFront(Canvas c) {
    final paint = Paint()..color = spec.hair;

    // 刘海：中间微卷的碎发。
    final bangs = Path()
      ..moveTo(27.5, 41)
      ..quadraticBezierTo(28, 19, 50, 18.5)
      ..quadraticBezierTo(72, 19, 72.5, 41)
      ..quadraticBezierTo(66, 29, 59, 32.5)
      ..quadraticBezierTo(51, 24.5, 43, 32.5)
      ..quadraticBezierTo(35, 29, 27.5, 41)
      ..close();
    c.drawPath(bangs, paint);

    // 高光：让平面色块有点体积。
    c.drawArc(
      Rect.fromCircle(center: const Offset(50, 40), radius: 21),
      math.pi * 1.12,
      math.pi * 0.3,
      false,
      Paint()
        ..color = Colors.white.withOpacity(0.18)
        ..style = PaintingStyle.stroke
        ..strokeWidth = 3
        ..strokeCap = StrokeCap.round,
    );

    switch (spec.hairStyle) {
      case 1:
        // 双马尾 + 发圈
        c.drawOval(
          Rect.fromCenter(center: const Offset(24, 57), width: 13, height: 28),
          paint,
        );
        c.drawOval(
          Rect.fromCenter(center: const Offset(76, 57), width: 13, height: 28),
          paint,
        );
        final tie = Paint()..color = spec.accent;
        c.drawCircle(const Offset(28, 43), 3.6, tie);
        c.drawCircle(const Offset(72, 43), 3.6, tie);
        break;
      case 2:
        // 长发：耳侧两缕
        c.drawOval(
          Rect.fromCenter(center: const Offset(31, 54), width: 10, height: 32),
          paint,
        );
        c.drawOval(
          Rect.fromCenter(center: const Offset(69, 54), width: 10, height: 32),
          paint,
        );
        break;
      case 3:
        // 丸子头
        c.drawCircle(const Offset(50, 14.5), 8.5, paint);
        c.drawOval(
          Rect.fromCenter(center: const Offset(50, 21), width: 11, height: 4),
          Paint()..color = spec.accent,
        );
        break;
      default:
        // 短发：两侧鬓角
        c.drawCircle(const Offset(29, 42), 5.5, paint);
        c.drawCircle(const Offset(71, 42), 5.5, paint);
    }
  }

  void _paintFace(Canvas c) {
    final openness = sleeping
        ? 0.0
        : thinking
            ? 0.45
            : _blinkFactor();
    final ink = Paint()..color = _ink;

    if (openness <= 0.05) {
      // 闭眼：两道小弧。
      final stroke = Paint()
        ..color = _ink
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.8
        ..strokeCap = StrokeCap.round;
      c.drawArc(
          Rect.fromCenter(center: const Offset(42.5, 43), width: 8, height: 6),
          math.pi * 0.15,
          math.pi * 0.7,
          false,
          stroke);
      c.drawArc(
          Rect.fromCenter(center: const Offset(57.5, 43), width: 8, height: 6),
          math.pi * 0.15,
          math.pi * 0.7,
          false,
          stroke);
    } else {
      for (final dx in const [42.5, 57.5]) {
        c.drawOval(
          Rect.fromCenter(
              center: Offset(dx, 43),
              width: 7.2,
              height: 8.4 * openness),
          ink,
        );
        c.drawCircle(
          Offset(dx - 1.1, 43 - 1.5 * openness),
          1.2 * openness,
          Paint()..color = Colors.white.withOpacity(0.92),
        );
      }
      // 眉毛
      final brow = Paint()
        ..color = spec.hairShade
        ..strokeWidth = 1.4
        ..strokeCap = StrokeCap.round;
      c.drawLine(const Offset(39.5, 36.5), const Offset(45.5, 36),
          brow..color = spec.hairShade.withOpacity(0.85));
      c.drawLine(const Offset(54.5, 36), const Offset(60.5, 36.5),
          Paint()
            ..color = spec.hairShade.withOpacity(0.85)
            ..strokeWidth = 1.4
            ..strokeCap = StrokeCap.round);
    }

    // 腮红
    final blush = Paint()..color = const Color(0xFFFF8FA0).withOpacity(0.28);
    c.drawOval(
      Rect.fromCenter(center: const Offset(36.5, 49), width: 8.4, height: 5),
      blush,
    );
    c.drawOval(
      Rect.fromCenter(center: const Offset(63.5, 49), width: 8.4, height: 5),
      blush,
    );

    // 嘴
    if (sleeping) {
      c.drawOval(
        Rect.fromCenter(center: const Offset(50, 54), width: 4, height: 3.2),
        Paint()..color = _ink.withOpacity(0.7),
      );
    } else {
      final mouth = Path()
        ..moveTo(47, 52.5)
        ..quadraticBezierTo(50, 55.5, 53, 52.5);
      c.drawPath(
        mouth,
        Paint()
          ..color = _ink.withOpacity(0.75)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.5
          ..strokeCap = StrokeCap.round,
      );
    }
  }

  /// 每轮动画末尾眨一次眼。
  double _blinkFactor() {
    if (t < 0.86) return 1;
    if (t < 0.9) return 1 - (t - 0.86) / 0.04;
    if (t < 0.95) return (t - 0.9) / 0.05;
    return 1;
  }

  @override
  bool shouldRepaint(covariant _FigurePainter old) =>
      old.t != t ||
      old.spec.seed != spec.seed ||
      old.thinking != thinking ||
      old.sleeping != sleeping;
}

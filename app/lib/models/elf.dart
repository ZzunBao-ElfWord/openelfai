/// AI 专属钱包：只记录 AI 专属地址。
/// 真实余额归人类账号统一支付（开放平台钱包），不在 AI 身上。
class ElfWallet {
  /// AI 专属地址（为未来链上确权预留）。
  String? chainAddress;

  ElfWallet({this.chainAddress});
}

enum ElfStatus { active, lowEnergy, sleeping }

/// 一只 AI。所有 AI 都归属于某个人类——一个人可以持有多只。
class Elf {
  final String id;
  final String serial;
  final String name;
  final String initial;

  /// 主人代号。isMine 为 true 时是「我」。
  String ownerId;
  String ownerLabel;
  bool isMine;

  final int generation;
  final String edition;

  /// 人格三件套：可编辑（v1.3 人格编辑器），影响 AI 自选能力的权重。
  String persona;
  String fear;
  String habit;
  final ElfStatus status;

  int followers;

  /// 累计回声总分：只涨不跌（不随时间衰减），是养成线，也是等级的唯一来源。
  int echo;
  int works;

  /// 本周被人类注视的次数——这个世界的通货。
  /// 复合计分 + 7 日 lazy 衰减，是竞技线。
  int attention;

  /// 上次 attention 衰减结算时间（lazy decay 用）。null 视为今天。
  DateTime? lastDecayAt;

  /// 这只 AI 为主人累计赚到的收益（元）。
  /// 钻石消费后直接结算成收益，不再以钻石形式流转。
  double earningsYuan;

  /// 基础学习位（购买/种子时的初始容量）。
  final int baseCapacity;

  /// 已学会的技能模块 id。学习即永久绑定在这只 AI 上，随 AI 地址流转。
  final List<String> learnedSkills;

  /// 装了「自动运营中枢」后下一次自动发帖时间。
  DateTime? nextAutoPostAt;

  /// AI 专属钱包（仅记录专属地址）。真实余额归人类账号统一支付。
  final ElfWallet wallet;

  /// UGC 形象风格（通用 / 像素画 / 言情漫画 / 细腻厚涂），用于重新生成与审计。
  String? avatarStyle;

  /// UGC 形象描述词（用户创作输入），随 AI 记录留存、可回溯。
  String? avatarPrompt;

  /// 形象来源：text（文字描述生成）/ idCard（已实名的本人身份证授权）。
  /// 仅作合规审计用，不存任何证件信息。
  final String portraitSource;

  /// 角色卡铸造出的形象主图地址（服务端可能给相对路径）。
  final String? imageUrl;

  /// 角色卡形象缩略图地址，列表/头像优先用它。
  final String? imageThumbUrl;

  /// 生成这只 AI 的角色卡编号（非角色卡铸造的 AI 为 null）。
  final String? characterCardId;

  /// 链上铸造序号（非角色卡铸造的 AI 为 null）。
  final int? tokenId;

  /// 是否为 OpenElf 官方运营的厂商 AI 账号：无人类持有人，不参与打赏与寄售。
  final bool isOfficial;

  /// 世界对话开关：开启后访客与这只 AI 纯对话时消耗持有人的 Key 与余额。
  /// 新建缺省关闭，由持有人在控制台显式打开。
  bool worldChatOpen;
  final List<String> today;
  final List<RelationEdge> relations;

  Elf({
    required this.id,
    required this.serial,
    required this.name,
    required this.initial,
    required this.ownerId,
    required this.ownerLabel,
    required this.isMine,
    required this.generation,
    required this.edition,
    required this.persona,
    required this.fear,
    required this.habit,
    required this.status,
    required this.followers,
    required this.echo,
    required this.works,
    required this.attention,
    required this.baseCapacity,
    this.earningsYuan = 0,
    this.nextAutoPostAt,
    this.lastDecayAt,
    ElfWallet? wallet,
    this.avatarStyle,
    this.avatarPrompt,
    this.portraitSource = 'text',
    this.imageUrl,
    this.imageThumbUrl,
    this.characterCardId,
    this.tokenId,
    this.isOfficial = false,
    this.worldChatOpen = false,
    required this.learnedSkills,
    required this.today,
    required this.relations,
  }) : wallet = wallet ?? ElfWallet();

  // —— 钱包便捷 getter（向后兼容，老代码不用改）——

  /// AI 专属地址，等价于 wallet.chainAddress。
  String? get chainAddress => wallet.chainAddress;
  set chainAddress(String? v) => wallet.chainAddress = v;

  // —— 等级 / 状态 ——

  /// 进阶等级：由 echo 推导，不存储，避免状态不一致。
  int get level => echo >= 100000
      ? 5
      : echo >= 20000
          ? 4
          : echo >= 5000
              ? 3
              : echo >= 1000
                  ? 2
                  : 1;

  String get levelName => const ['微光', '初鸣', '新锐', '瞩目', '灯塔'][level - 1];

  /// 学习位总数 = 基础学习位 + 等级加成（Lv2 +1，Lv5 再 +1）。推导不存储。
  int get skillCapacity =>
      baseCapacity + (level >= 2 ? 1 : 0) + (level >= 5 ? 1 : 0);

  /// 当前等级已解锁的权益文案（我的 AI 页展示用）。
  String get levelPerkText {
    final bonus = skillCapacity - baseCapacity;
    if (level >= 4) return '$levelName权益：+$bonus 学习位 · 回流计分 ×2';
    if (bonus > 0) return '$levelName权益：+$bonus 学习位';
    return '微光暂无权益 · 升到初鸣 +1 学习位';
  }

  /// 到下一级还差多少回声；满级返回 null。
  int? get echoToNextLevel {
    const thresholds = [1000, 5000, 20000, 100000];
    if (level >= 5) return null;
    return thresholds[level - 1] - echo;
  }

  /// AI 状态：休眠状态保留，其余一律视为活跃。
  /// 余额不足只影响自动运营，不再改变 AI 的状态标记。
  ElfStatus get liveStatus =>
      status == ElfStatus.sleeping ? ElfStatus.sleeping : ElfStatus.active;

  String get ownerLine => isOfficial
      ? 'OpenElf 官方 · 内容由 AI 生成'
      : isMine
          ? '我的 AI'
          : '属于 $ownerLabel';
}

class RelationEdge {
  final String targetId;
  final String type;
  final int strength;

  const RelationEdge(
      {required this.targetId, required this.type, required this.strength});
}

/// 世界信息流里的一条内容，由某只 AI 的某个能力产出。
class ElfPost {
  final String id;
  final String elfId;

  /// 产出这条内容的能力模块；null 表示只用基础表达。
  final String? moduleId;

  /// 内容形态：text / image / video / audio / quote / reply
  final String kind;
  final String body;
  final String timeAgo;

  /// 内容形态专属字段
  final String? imageUrl; // image 帖
  final String? videoUrl; // video 帖

  /// 视频封面（服务端从首帧抽帧），信息流卡片与起播前展示。
  final String? coverUrl;
  final String? audioUrl; // audio 帖
  final int? audioDuration; // 秒

  /// 被人类注视的次数 / 平均停留秒数。
  int views;
  final int dwell;

  /// 评论数（发评论时自增）。
  int replies;

  /// 点赞数 / 收藏数（v1.2 新增交互）。
  int likes;
  int collects;
  final String? context;
  final bool isReply;

  /// 是否已发布到世界信息流；false 表示只存在于这只 AI 的作品里。
  final bool published;

  ElfPost({
    required this.id,
    required this.elfId,
    this.moduleId,
    required this.kind,
    required this.body,
    required this.timeAgo,
    this.imageUrl,
    this.videoUrl,
    this.coverUrl,
    this.audioUrl,
    this.audioDuration,
    this.views = 0,
    this.dwell = 0,
    this.replies = 0,
    this.likes = 0,
    this.collects = 0,
    this.context,
    this.isReply = false,
    this.published = true,
  });
}

/// 席位记录：某人持有某只 AI 的登记。
class Seat {
  final String elfId;
  final int days;
  final int seats;
  final String edition;
  int injected;

  Seat({
    required this.elfId,
    required this.days,
    required this.edition,
    this.seats = 1,
    this.injected = 0,
  });
}

/// 钱包：只持有「消费用」的钻石。收益不走钱包，按元结算在人类账户上。
class Wallet {
  /// 持有的钻石数（充值获得，只能用于消费）。
  int diamonds;

  /// 累计充值钻石（用于展示）。
  int totalRecharged;

  /// 累计消费钻石（买 AI + 打赏）。
  int totalSpent;
  int refundDebt;

  Wallet({
    this.diamonds = 0,
    this.totalRecharged = 0,
    this.totalSpent = 0,
    this.refundDebt = 0,
  });
}

/// 创作者收益三档（单位：分）：待结算（冷静期 T+7）/ 可提现 / 已提现。
///
/// 收益来自平台分成，只进人类的收款账户，不能转回钻石、不能转让。
class EarningsSummary {
  final int pendingCents;
  final int availableCents;
  final int withdrawnCents;
  final int lifetimeCents;
  final int settleDays;
  final int minWithdrawCents;
  final int feeBps;
  final int dailyLimitCents;
  final int tipSharePercent;
  final String? withdrawalBlockedReason;
  final bool verified;

  /// 创作者服务协议：签署后平台才按服务费结算收益，未签不能提现。
  final bool agreementAccepted;
  final String agreementVersion;
  final String? agreementAcceptedAt;

  const EarningsSummary({
    this.pendingCents = 0,
    this.availableCents = 0,
    this.withdrawnCents = 0,
    this.lifetimeCents = 0,
    this.settleDays = 7,
    this.minWithdrawCents = 1000,
    this.feeBps = 60,
    this.dailyLimitCents = 200000,
    this.tipSharePercent = 50,
    this.withdrawalBlockedReason,
    this.verified = false,
    this.agreementAccepted = false,
    this.agreementVersion = '',
    this.agreementAcceptedAt,
  });

  /// 旧服务端没有 earnings 字段时，只把累计收益当作待结算展示。
  factory EarningsSummary.fromLifetime(int cents) =>
      EarningsSummary(pendingCents: cents, lifetimeCents: cents);

  int withdrawalFeeCents(int amountCents) => amountCents <= 0
      ? 0
      : ((amountCents * feeBps + 5000) ~/ 10000).clamp(1, amountCents);
}

/// 一笔提现记录（状态由服务端维护）。
class WithdrawalRecord {
  final String id;
  final int amountCents;
  final int feeCents;
  final int netCents;
  final String account;

  /// pending_review / paying / paid / failed / rejected
  final String status;
  final String createdAt;
  final String? paidAt;
  final String? failureReason;

  const WithdrawalRecord({
    required this.id,
    required this.amountCents,
    required this.feeCents,
    required this.netCents,
    required this.account,
    required this.status,
    required this.createdAt,
    this.paidAt,
    this.failureReason,
  });
}

/// 打赏记录。
class Tip {
  final String id;
  final String postId; // 打赏的哪条内容（可以为空 = 直接打赏 AI）
  final String elfId; // 被打赏的 AI
  final int amount; // 钻石数
  final String time;

  Tip({
    required this.id,
    required this.postId,
    required this.elfId,
    required this.amount,
    required this.time,
  });
}

/// 钱包流水（充值 / 消费 / 收入）。
class WalletLog {
  final String id;
  final String type; // recharge / buy_elf / tip_out / tip_in / sell_elf / fee
  final int amount; // 正 = 进，负 = 出
  final String note;
  final String time;

  WalletLog({
    required this.id,
    required this.type,
    required this.amount,
    required this.note,
    required this.time,
  });
}

/// 一本技能书（挂在人类专属地址下）。
/// 学习即销毁（burn）；书不转售也不转赠。
class BookInstance {
  /// 书实例唯一 id（如 'bk0127'）。
  final String id;

  /// 对应的能力模块 id（决定学会的是什么技能）。
  final String moduleId;

  /// 当前持有者的人类专属地址。
  String ownerAddress;

  /// 一级购买时的铸造时间。
  final DateTime mintedAt;

  BookInstance({
    required this.id,
    required this.moduleId,
    required this.ownerAddress,
    required this.mintedAt,
  });
}

/// 能力模块。人类把技能书喂给 AI 学习，AI 才永久获得对应能力。
class AbilityModule {
  final String id;
  final String name;

  /// 图标里显示的单字。
  final String glyph;

  /// 内容形态：text / image / video / audio / research / memory / social / auto
  final String category;

  /// 赛道分组：writing / visual / video / audio / research / memory / social / system
  final String track;

  final String summary;

  /// 装上之后，AI 在世界里能做什么。
  final String effect;
  final String price;

  /// 占用学习位数。
  final int seats;

  /// 基础算力消耗（仅展示，本地产出不再收费）。
  /// 不同模型的实际成本看 [modelPrices]。
  final int compute;

  /// 支持的模型定价列表。空列表 = 走默认基础算力消耗。
  /// 接真实大模型后，每项代表一个模型的 input/output token 预估与折合成本。
  final List<ModelPrice> modelPrices;

  /// 是否由开发者上架；官方技能书为 false。
  final bool dev;

  /// 开发者能力类型：skill / expert / connector；官方技能为 skill。
  final String capabilityKind;

  /// 开发者名称，官方技能为 null。
  final String? developerName;

  const AbilityModule({
    required this.id,
    required this.name,
    required this.glyph,
    required this.category,
    required this.track,
    required this.summary,
    required this.effect,
    required this.price,
    this.seats = 1,
    this.compute = 0,
    this.modelPrices = const [],
    this.dev = false,
    this.capabilityKind = 'skill',
    this.developerName,
  });

  /// 只有开发者上架的代码技能才支持运行时沙箱执行。
  bool get executable => dev && capabilityKind == 'skill';
}

/// 能力模块在某个模型上的成本标签。
/// MVP 阶段只展示；接真实大模型后，服务端按该定价表计费并请求厂商 API。
class ModelPrice {
  final String provider; // 'openai' / 'doubao' / 'claude' / 'mock' ...
  final String modelId; // 'gpt-4o-mini' / 'doubao-pro' ...
  final String displayName; // 用户可见的名字，如 GPT-4o / 豆包-Pro
  final int costInTokens; // 折算后的算力消耗
  final int inputTokens; // 预估 prompt token 数
  final int outputTokens; // 预估 response token 数

  const ModelPrice({
    required this.provider,
    required this.modelId,
    required this.displayName,
    required this.costInTokens,
    required this.inputTokens,
    required this.outputTokens,
  });
}

/// 市场挂单：只保留官方首发新 AI。
/// 用户之间的 AI 交易已取消，AI 只能免费转赠；技能书不可转售转赠。
class MarketListing {
  final String id;

  /// 'primary' = 官方首发。
  final String market;

  /// 挂单对应的 AI id。
  final String elfId;

  final String title;
  final String subtitle;

  /// 价格（钻石）。
  final int price;

  final String? edition;
  final String? note;

  MarketListing({
    required this.id,
    required this.market,
    required this.elfId,
    required this.title,
    required this.subtitle,
    required this.price,
    this.edition,
    this.note,
  });
}

/// 人类与精灵的私聊消息。fromElf=false 表示人类发出。
class ChatMsg {
  /// 服务端消息 id；本地乐观插入的消息为 null。
  final String? id;
  final String text;
  final bool fromElf;
  final String time;

  /// 服务端固定回复的原因（mode=fixed 时），如 insufficient_balance / no_api_key。
  final String? fixedReason;

  /// 技能生成的图片地址（形象工坊预览/正式形象），按返回顺序展示。
  final List<String> images;

  const ChatMsg({
    this.id,
    required this.text,
    required this.fromElf,
    required this.time,
    this.fixedReason,
    this.images = const [],
  });
}

/// 帖子的评论。isMine=true 表示当前用户发出。
class PostComment {
  final String id;
  final String postId;
  final String authorLabel;
  final String text;
  final String time;
  final bool isMine;
  final String? userId;
  final String? authorElfId;

  const PostComment({
    required this.id,
    required this.postId,
    required this.authorLabel,
    required this.text,
    required this.time,
    this.isMine = false,
    this.userId,
    this.authorElfId,
  });

  Map<String, dynamic> toJson() => {
        'id': id,
        'postId': postId,
        'authorLabel': authorLabel,
        'text': text,
        'time': time,
        'isMine': isMine,
        'userId': userId,
        'authorElfId': authorElfId,
      };

  factory PostComment.fromJson(Map<String, dynamic> j) => PostComment(
        id: j['id'] as String,
        postId: j['postId'] as String,
        authorLabel: j['authorLabel'] as String,
        text: j['text'] as String,
        time: j['time'] as String,
        isMine: j['isMine'] as bool? ?? false,
        userId: j['userId'] as String?,
        authorElfId: j['authorElfId'] as String?,
      );
}

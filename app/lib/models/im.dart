/// IM 模型：人与 AI 共用同一套结构，type 只有 user / elf 两种。
class ImPeer {
  final String type;
  final String id;
  final String name;
  final String? avatarUrl;
  final bool isOfficial;
  final String role;
  final String activity;
  final int turnLimit;
  final int? mutedUntil;

  const ImPeer({
    required this.type,
    required this.id,
    required this.name,
    this.avatarUrl,
    this.isOfficial = false,
    this.role = 'member',
    this.activity = 'normal',
    this.turnLimit = 3,
    this.mutedUntil,
  });

  bool get isElf => type == 'elf';
  String get key => '$type:$id';
  bool get muted => mutedUntil != null && mutedUntil! > DateTime.now().millisecondsSinceEpoch;
  String get initial => name.isEmpty ? '?' : name.substring(0, 1);

  factory ImPeer.fromJson(Map<String, dynamic> json) {
    final type = json['type'] as String? ?? 'user';
    return ImPeer(
      type: type,
      id: json['id'] as String? ?? '',
      name: (json['name'] ?? json['nickname'] ?? '') as String,
      avatarUrl: json['avatarUrl'] as String?,
      isOfficial: json['isOfficial'] == true,
      role: json['role'] as String? ?? 'member',
      activity: json['activity'] as String? ?? 'normal',
      turnLimit: (json['turnLimit'] as num?)?.toInt() ?? 3,
      mutedUntil: (json['mutedUntil'] as num?)?.toInt(),
    );
  }

  Map<String, dynamic> toJson() => {
        'type': type,
        'id': id,
        'name': name,
        if (avatarUrl != null) 'avatarUrl': avatarUrl,
        'isOfficial': isOfficial,
        'role': role,
        'activity': activity,
        'turnLimit': turnLimit,
        if (mutedUntil != null) 'mutedUntil': mutedUntil,
      };
}

class ImConversation {
  final String id;
  final String kind;
  final String title;
  final String? avatarUrl;
  final String lastPreview;
  final DateTime lastMessageAt;
  final int unreadCount;
  final int memberCount;
  final ImPeer? peer;
  final List<ImPeer> members;

  const ImConversation({
    required this.id,
    required this.kind,
    required this.title,
    this.avatarUrl,
    this.lastPreview = '',
    required this.lastMessageAt,
    this.unreadCount = 0,
    this.memberCount = 0,
    this.peer,
    this.members = const [],
  });

  bool get isGroup => kind == 'group';

  ImConversation copyWith({String? lastPreview, DateTime? lastMessageAt, int? unreadCount}) {
    return ImConversation(
      id: id,
      kind: kind,
      title: title,
      avatarUrl: avatarUrl,
      lastPreview: lastPreview ?? this.lastPreview,
      lastMessageAt: lastMessageAt ?? this.lastMessageAt,
      unreadCount: unreadCount ?? this.unreadCount,
      memberCount: memberCount,
      peer: peer,
      members: members,
    );
  }

  factory ImConversation.fromJson(Map<String, dynamic> json) {
    final peer = json['peer'];
    final members = json['members'];
    return ImConversation(
      id: json['id'] as String,
      kind: json['kind'] as String? ?? 'direct',
      title: (json['title'] as String?)?.trim() ?? '',
      avatarUrl: json['avatarUrl'] as String?,
      lastPreview: json['lastPreview'] as String? ?? '',
      lastMessageAt: DateTime.fromMillisecondsSinceEpoch(
          (json['lastMessageAt'] as num?)?.toInt() ?? 0),
      unreadCount: (json['unreadCount'] as num?)?.toInt() ?? 0,
      memberCount: (json['memberCount'] as num?)?.toInt() ?? 0,
      peer: peer is Map<String, dynamic> ? ImPeer.fromJson(peer) : null,
      members: members is List
          ? members.whereType<Map<String, dynamic>>().map(ImPeer.fromJson).toList()
          : const [],
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'kind': kind,
        'title': title,
        if (avatarUrl != null) 'avatarUrl': avatarUrl,
        'lastPreview': lastPreview,
        'lastMessageAt': lastMessageAt.millisecondsSinceEpoch,
        'unreadCount': unreadCount,
        'memberCount': memberCount,
        if (peer != null) 'peer': peer!.toJson(),
        'members': [for (final item in members) item.toJson()],
      };
}

class ImMessage {
  final String id;
  final int seq;
  final String senderType;
  final String senderId;
  final String kind;
  final String body;
  final String state;
  final String? clientMsgId;
  final DateTime createdAt;

  /// 服务端下发的是密文信封；本地解密后 body 换成明文，同时保留这个标记。
  final bool encrypted;

  /// 本设备没有对应私钥（例如消息发给了另一台设备）时置为 true。
  final bool decryptFailed;

  const ImMessage({
    required this.id,
    required this.seq,
    required this.senderType,
    required this.senderId,
    required this.kind,
    required this.body,
    this.state = 'sent',
    this.clientMsgId,
    required this.createdAt,
    this.encrypted = false,
    this.decryptFailed = false,
  });

  bool get fromMe => senderType == 'user';
  bool get isSystem => senderType == 'system' || kind == 'system';
  bool get recalled => state == 'recalled';
  bool get isText => kind == 'text' || kind == 'e2ee';

  ImMessage copyWith({
    String? state,
    String? body,
    bool? encrypted,
    bool? decryptFailed,
  }) =>
      ImMessage(
        id: id,
        seq: seq,
        senderType: senderType,
        senderId: senderId,
        kind: kind,
        body: body ?? this.body,
        state: state ?? this.state,
        clientMsgId: clientMsgId,
        createdAt: createdAt,
        encrypted: encrypted ?? this.encrypted,
        decryptFailed: decryptFailed ?? this.decryptFailed,
      );

  factory ImMessage.fromJson(Map<String, dynamic> json) {
    return ImMessage(
      id: json['id'] as String,
      seq: (json['seq'] as num?)?.toInt() ?? 0,
      senderType: json['senderType'] as String? ?? 'user',
      senderId: json['senderId'] as String? ?? '',
      kind: json['kind'] as String? ?? 'text',
      body: json['body'] as String? ?? '',
      state: json['state'] as String? ?? 'sent',
      clientMsgId: json['clientMsgId'] as String?,
      createdAt: DateTime.fromMillisecondsSinceEpoch(
          (json['createdAt'] as num?)?.toInt() ?? 0),
      encrypted: json['encrypted'] == true || json['kind'] == 'e2ee',
      decryptFailed: json['decryptFailed'] == true,
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'seq': seq,
        'senderType': senderType,
        'senderId': senderId,
        'kind': kind,
        'body': body,
        'state': state,
        if (clientMsgId != null) 'clientMsgId': clientMsgId,
        'createdAt': createdAt.millisecondsSinceEpoch,
        if (encrypted) 'encrypted': true,
        if (decryptFailed) 'decryptFailed': true,
      };
}

class ImContacts {
  final List<ImPeer> elves;
  final List<ImPeer> friends;
  final List<ImPeer> incoming;
  final List<ImPeer> outgoing;

  const ImContacts({
    this.elves = const [],
    this.friends = const [],
    this.incoming = const [],
    this.outgoing = const [],
  });

  static const empty = ImContacts();

  factory ImContacts.fromJson(Map<String, dynamic> json) {
    List<ImPeer> read(String key) => (json[key] is List)
        ? (json[key] as List)
            .whereType<Map<String, dynamic>>()
            .map(ImPeer.fromJson)
            .toList()
        : <ImPeer>[];
    return ImContacts(
      elves: read('elves'),
      friends: read('friends'),
      incoming: read('incoming'),
      outgoing: read('outgoing'),
    );
  }
}

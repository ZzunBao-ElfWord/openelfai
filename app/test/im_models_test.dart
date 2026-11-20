import 'package:flutter_test/flutter_test.dart';
import 'package:openelf/models/im.dart';

void main() {
  test('会话解析：1v1 带对端信息', () {
    final conversation = ImConversation.fromJson({
      'id': 'c1',
      'kind': 'direct',
      'title': '小甲',
      'lastPreview': '你好',
      'lastMessageAt': 1700000000000,
      'unreadCount': 2,
      'memberCount': 2,
      'peer': {
        'type': 'elf',
        'id': 'elf_a',
        'name': '小甲',
        'isOfficial': false,
      },
    });
    expect(conversation.isGroup, isFalse);
    expect(conversation.title, '小甲');
    expect(conversation.unreadCount, 2);
    expect(conversation.peer?.isElf, isTrue);
    expect(conversation.lastMessageAt.millisecondsSinceEpoch, 1700000000000);
    expect(conversation.copyWith(unreadCount: 0).unreadCount, 0);
  });

  test('群聊解析：成员列表与撤回状态', () {
    final conversation = ImConversation.fromJson({
      'id': 'c2',
      'kind': 'group',
      'title': '周末计划',
      'lastMessageAt': 0,
      'members': [
        {'type': 'user', 'id': 'u1', 'nickname': '甲'},
        {'type': 'elf', 'id': 'elf_a', 'name': '小甲'},
      ],
    });
    expect(conversation.isGroup, isTrue);
    expect(conversation.members.length, 2);
    expect(conversation.members.first.name, '甲');

    final message = ImMessage.fromJson({
      'id': 'm1',
      'seq': 3,
      'senderType': 'elf',
      'senderId': 'elf_a',
      'kind': 'text',
      'body': '在',
      'state': 'recalled',
      'createdAt': 1700000000000,
    });
    expect(message.recalled, isTrue);
    expect(message.fromMe, isFalse);
    expect(message.copyWith(state: 'sent').state, 'sent');
  });

  test('通讯录解析：缺字段时降级为空列表', () {
    final contacts = ImContacts.fromJson({
      'elves': [
        {'type': 'elf', 'id': 'off_1', 'name': '官方一号', 'isOfficial': true},
      ],
    });
    expect(contacts.elves.single.isOfficial, isTrue);
    expect(contacts.friends, isEmpty);
    expect(contacts.incoming, isEmpty);
  });

  test('AI 与人的头像首字与禁言状态', () {
    final peer = ImPeer.fromJson({
      'type': 'elf',
      'id': 'elf_a',
      'name': '小甲',
      'mutedUntil': DateTime.now().millisecondsSinceEpoch + 60000,
    });
    expect(peer.initial, '小');
    expect(peer.muted, isTrue);
    expect(const ImPeer(type: 'user', id: 'u1', name: '').initial, '?');
  });

  test('加密消息可序列化到本地缓存并回读', () {
    final message = ImMessage.fromJson({
      'id': 'm2',
      'seq': 9,
      'senderType': 'user',
      'senderId': 'u2',
      'kind': 'e2ee',
      'body': '{"v":1,"entries":[]}',
      'createdAt': 1700000000000,
      'encrypted': true,
    });
    expect(message.encrypted, isTrue);
    expect(message.isText, isTrue);

    final decoded = ImMessage.fromJson(message.copyWith(body: '今晚见').toJson());
    expect(decoded.body, '今晚见');
    expect(decoded.encrypted, isTrue);
    expect(decoded.decryptFailed, isFalse);

    final failed = ImMessage.fromJson(
        message.copyWith(body: '', decryptFailed: true).toJson());
    expect(failed.decryptFailed, isTrue);
  });

  test('会话序列化可回读，含对端与成员', () {
    final conversation = ImConversation.fromJson({
      'id': 'c9',
      'kind': 'direct',
      'title': '乙',
      'lastPreview': '[加密消息]',
      'lastMessageAt': 1700000000000,
      'unreadCount': 1,
      'memberCount': 2,
      'peer': {'type': 'user', 'id': 'u2', 'nickname': '乙'},
      'members': [
        {'type': 'user', 'id': 'u2', 'nickname': '乙'},
      ],
    });
    final decoded = ImConversation.fromJson(conversation.toJson());
    expect(decoded.id, 'c9');
    expect(decoded.lastPreview, '[加密消息]');
    expect(decoded.peer?.type, 'user');
    expect(decoded.members.single.name, '乙');
  });
}

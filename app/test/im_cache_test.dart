import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:openelf/models/im.dart';
import 'package:openelf/persistence/im_cache.dart';

ImConversation _group(String id) => ImConversation.fromJson({
      'id': id,
      'kind': 'group',
      'title': '多 AI 群聊',
      'lastPreview': '小甲：在',
      'lastMessageAt': 1700000000000,
      'unreadCount': 2,
      'memberCount': 3,
      'members': [
        {'type': 'user', 'id': 'u1', 'nickname': '甲'},
        {'type': 'elf', 'id': 'elf_a', 'name': '小甲'},
      ],
    });

ImConversation _aiDirect(String id) => ImConversation.fromJson({
      'id': id,
      'kind': 'direct',
      'title': '小乙',
      'lastPreview': '今天过得怎么样',
      'lastMessageAt': 1700000001000,
      'unreadCount': 1,
      'memberCount': 2,
      'peer': {'type': 'elf', 'id': 'elf_b', 'name': '小乙'},
      'members': [
        {'type': 'elf', 'id': 'elf_b', 'name': '小乙'},
      ],
    });

ImMessage _message(String id, int seq, String body,
        {String senderType = 'elf', String senderId = 'elf_a'}) =>
    ImMessage(
      id: id,
      seq: seq,
      senderType: senderType,
      senderId: senderId,
      kind: 'text',
      body: body,
      createdAt: DateTime.fromMillisecondsSinceEpoch(1700000000000 + seq),
    );

void main() {
  late Directory temp;

  setUp(() async {
    temp = await Directory.systemTemp.createTemp('openelf_im_cache');
  });

  tearDown(() async {
    await ImCache.instance.clear();
    if (await temp.exists()) await temp.delete(recursive: true);
  });

  test('群聊与 AI 会话的消息都落盘，重新打开后可回读', () async {
    final writer = ImCache.forTest();
    await writer.open('u1', directory: temp);
    final group = _group('c_group');
    final ai = _aiDirect('c_ai');
    writer.scheduleSave(
      conversations: [group, ai],
      messages: {
        group.id: [
          _message('m1', 1, '大家好', senderType: 'user', senderId: 'u1'),
          _message('m2', 2, '你好呀'),
        ],
        ai.id: [_message('m3', 1, '今天过得怎么样', senderId: 'elf_b')],
      },
    );
    await writer.flush();

    final reader = ImCache.forTest();
    await reader.open('u1', directory: temp);
    expect(reader.loadConversations().map((item) => item.id).toSet(),
        {'c_group', 'c_ai'});
    expect(reader.loadMessages('c_group').map((item) => item.body),
        ['大家好', '你好呀']);
    expect(reader.loadMessages('c_ai').single.body, '今天过得怎么样');
    // 群聊类型与 AI 对端信息也要完整回读。
    final restored = reader.loadConversations().firstWhere((item) => item.id == 'c_group');
    expect(restored.isGroup, isTrue);
    expect(restored.unreadCount, 2);
    expect(restored.members.length, 2);
  });

  test('单个会话只保留最近 200 条', () async {
    final cache = ImCache.forTest();
    await cache.open('u1', directory: temp);
    final ai = _aiDirect('c_ai');
    cache.scheduleSave(
      conversations: [ai],
      messages: {
        ai.id: [
          for (var i = 1; i <= 250; i += 1) _message('m$i', i, '第 $i 条'),
        ],
      },
    );
    await cache.flush();

    final reader = ImCache.forTest();
    await reader.open('u1', directory: temp);
    final restored = reader.loadMessages('c_ai');
    expect(restored.length, ImCache.maxMessagesPerConversation);
    expect(restored.first.seq, 51);
    expect(restored.last.seq, 250);
  });

  test('不在会话列表里的历史消息会被清理', () async {
    final cache = ImCache.forTest();
    await cache.open('u1', directory: temp);
    final group = _group('c_group');
    final ai = _aiDirect('c_ai');
    cache.scheduleSave(
      conversations: [group, ai],
      messages: {
        group.id: [_message('m1', 1, '留下')],
        ai.id: [_message('m2', 1, '应被清理')],
      },
    );
    await cache.flush();

    // 第二次只保留群聊，AI 会话已被服务端移除。
    cache.scheduleSave(
      conversations: [group],
      messages: {
        group.id: [_message('m1', 1, '留下')],
        ai.id: [_message('m2', 1, '应被清理')],
      },
    );
    await cache.flush();

    final raw = jsonDecode(
        await File('${temp.path}/im_cache.json').readAsString());
    expect((raw['messages'] as Map).containsKey('c_ai'), isFalse);
    expect((raw['conversations'] as List).length, 1);
  });

  test('退出登录时缓存文件被删除', () async {
    final cache = ImCache.forTest();
    await cache.open('u1', directory: temp);
    cache.scheduleSave(
      conversations: [_group('c_group')],
      messages: {
        'c_group': [_message('m1', 1, 'hi')],
      },
    );
    await cache.flush();
    final file = File('${temp.path}/im_cache.json');
    expect(await file.exists(), isTrue);

    await cache.clear();
    expect(await file.exists(), isFalse);
    expect(cache.loadConversations(), isEmpty);
  });

  test('换账号会清掉上一个账号的缓存', () async {
    final cache = ImCache.forTest();
    await cache.open('u1', directory: temp);
    cache.scheduleSave(
      conversations: [_group('c_group')],
      messages: {
        'c_group': [_message('m1', 1, 'hi')],
      },
    );
    await cache.flush();

    await cache.open('u2', directory: temp);
    expect(cache.loadConversations(), isEmpty);
    expect(await File('${temp.path}/im_cache.json').exists(), isFalse);
  });
}

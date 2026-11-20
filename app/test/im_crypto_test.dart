import 'dart:convert';

import 'package:cryptography/cryptography.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:openelf/services/im_crypto.dart';

const _aliceDevice = 'im_alice000000000000000';
const _bobDevice = 'im_bob0000000000000000';

void main() {
  test('一对设备各自持有私钥，互相只能解自己的那份密文', () async {
    final x25519 = X25519();
    final alicePair = await x25519.newKeyPair();
    final bobPair = await x25519.newKeyPair();
    final alice = ImCrypto.forTest(keyPair: alicePair, deviceId: _aliceDevice);
    final bob = ImCrypto.forTest(keyPair: bobPair, deviceId: _bobDevice);

    final alicePublic =
        base64Encode((await alicePair.extractPublicKey()).bytes);
    final bobPublic = base64Encode((await bobPair.extractPublicKey()).bytes);

    final envelope = await alice.encrypt(
      conversationId: 'conv-1',
      plaintext: '今晚八点见',
      recipients: [
        ImRecipientKey(userId: 'bob', deviceId: _bobDevice, publicKey: bobPublic),
        ImRecipientKey(
            userId: 'alice', deviceId: _aliceDevice, publicKey: alicePublic),
      ],
    );

    expect(envelope.contains('今晚八点见'), isFalse, reason: '信封里不能出现明文');

    final atBob = await bob.decrypt(
      conversationId: 'conv-1',
      envelope: envelope,
      deviceId: _bobDevice,
    );
    expect(atBob, '今晚八点见');

    // 自己的另一台设备也能解，换机后聊天记录可读。
    final atAlice = await alice.decrypt(
      conversationId: 'conv-1',
      envelope: envelope,
      deviceId: _aliceDevice,
    );
    expect(atAlice, '今晚八点见');
  });

  test('非目标设备与错误的会话标识都解不开', () async {
    final x25519 = X25519();
    final alicePair = await x25519.newKeyPair();
    final bobPair = await x25519.newKeyPair();
    final alice = ImCrypto.forTest(keyPair: alicePair, deviceId: _aliceDevice);
    final bob = ImCrypto.forTest(keyPair: bobPair, deviceId: _bobDevice);
    final bobPublic = base64Encode((await bobPair.extractPublicKey()).bytes);

    final envelope = await alice.encrypt(
      conversationId: 'conv-1',
      plaintext: '只有鲍勃能看',
      recipients: [
        ImRecipientKey(userId: 'bob', deviceId: _bobDevice, publicKey: bobPublic),
      ],
    );

    expect(
      await alice.decrypt(
        conversationId: 'conv-1',
        envelope: envelope,
        deviceId: _aliceDevice,
      ),
      isNull,
      reason: '信封里没有爱丽丝设备的密文',
    );
    expect(
      await bob.decrypt(
        conversationId: 'conv-2',
        envelope: envelope,
        deviceId: _bobDevice,
      ),
      isNull,
      reason: '会话标识参与密钥派生，换会话即失效',
    );
    expect(await bob.decrypt(conversationId: 'conv-1', envelope: '{}', deviceId: _bobDevice),
        isNull);
  });

  test('写入的接收设备公钥无效时拒绝加密', () async {
    final alice = ImCrypto.forTest(
        keyPair: await X25519().newKeyPair(), deviceId: _aliceDevice);
    await expectLater(
      alice.encrypt(
        conversationId: 'conv-1',
        plaintext: 'hi',
        recipients: const [
          ImRecipientKey(userId: 'bob', deviceId: _bobDevice, publicKey: 'short'),
        ],
      ),
      throwsA(isA<ImCryptoException>()),
    );
  });

  test('群聊信封同时覆盖成员设备与 AI 运行时，各解各的', () async {
    final x25519 = X25519();
    final alicePair = await x25519.newKeyPair();
    final alicePadPair = await x25519.newKeyPair();
    final bobPair = await x25519.newKeyPair();
    final agentPair = await x25519.newKeyPair();
    final alice = ImCrypto.forTest(keyPair: alicePair, deviceId: 'im_alice000000000000000');
    final alicePad = ImCrypto.forTest(keyPair: alicePadPair, deviceId: 'im_alicepad000000000000');
    final bob = ImCrypto.forTest(keyPair: bobPair, deviceId: 'im_bob0000000000000000');
    final agent = ImCrypto.forTest(keyPair: agentPair, deviceId: 'agent_runtime');

    Future<String> publicOf(SimpleKeyPair pair) async =>
        base64Encode((await pair.extractPublicKey()).bytes);

    final envelope = await alice.encrypt(
      conversationId: 'group-1',
      plaintext: '明早十点开会',
      recipients: [
        ImRecipientKey(userId: 'bob', deviceId: 'im_bob0000000000000000', publicKey: await publicOf(bobPair)),
        ImRecipientKey(userId: 'alice', deviceId: 'im_alice000000000000000', publicKey: await publicOf(alicePair)),
        ImRecipientKey(userId: 'alice', deviceId: 'im_alicepad000000000000', publicKey: await publicOf(alicePadPair)),
        ImRecipientKey(userId: 'elf_a', deviceId: 'agent_runtime', publicKey: await publicOf(agentPair)),
      ],
    );

    expect(
      await bob.decrypt(conversationId: 'group-1', envelope: envelope, deviceId: 'im_bob0000000000000000'),
      '明早十点开会',
    );
    expect(
      await alicePad.decrypt(conversationId: 'group-1', envelope: envelope, deviceId: 'im_alicepad000000000000'),
      '明早十点开会',
    );
    expect(
      await agent.decrypt(conversationId: 'group-1', envelope: envelope, deviceId: 'agent_runtime'),
      '明早十点开会',
      reason: 'AI 参与方用运行时密钥解自己那一份',
    );

    final outsider = ImCrypto.forTest(
        keyPair: await x25519.newKeyPair(), deviceId: 'im_outsider000000000000');
    expect(
      await outsider.decrypt(
          conversationId: 'group-1', envelope: envelope, deviceId: 'im_outsider000000000000'),
      isNull,
    );
  });
}

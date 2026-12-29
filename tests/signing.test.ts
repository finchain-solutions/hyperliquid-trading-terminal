import { privateKeyToAccount } from 'viem/accounts'
import { expect, test } from 'vitest'
import { accountTypedData, actionHash, signTradingAction, splitSignature } from '../src/hl/signing.ts'
import type { Hex } from '../src/hl/types.ts'

// Expected values are copied from tests/signing_test.py of the official hyperliquid-python-sdk (MIT).
// The key is that file's public test key. Never use it for anything else.
const wallet = privateKeyToAccount('0x0123456789012345678901234567890123456789012345678901234567890123')
const VAULT = '0x1719884eb866cb12b2287399b15f7db5e7d775ea'

const order = (extra: object = {}, t: object = { limit: { tif: 'Gtc' } }) => ({
  type: 'order', orders: [{ a: 1, b: true, p: '100', s: '100', r: false, t, ...extra }], grouping: 'na',
})

const cases: [string, unknown, Hex | null, [string, string, number], [string, string, number]][] = [
  ['dummy action', { type: 'dummy', num: 100000000000 }, null,
    ['0x53749d5b30552aeb2fca34b530185976545bb22d0b3ce6f62e31be961a59298', '0x755c40ba9bf05223521753995abb2f73ab3229be8ec921f350cb447e384d8ed8', 27],
    ['0x542af61ef1f429707e3c76c5293c80d01f74ef853e34b76efffcb57e574f9510', '0x17b8b32f086e8cdede991f1e2c529f5dd5297cbe8128500e00cbaf766204a613', 28]],
  ['limit order', order(), null,
    ['0xd65369825a9df5d80099e513cce430311d7d26ddf477f5b3a33d2806b100d78e', '0x2b54116ff64054968aa237c20ca9ff68000f977c93289157748a3162b6ea940e', 28],
    ['0x82b2ba28e76b3d761093aaded1b1cdad4960b3af30212b343fb2e6cdfa4e3d54', '0x6b53878fc99d26047f4d7e8c90eb98955a109f44209163f52d8dc4278cbbd9f5', 27]],
  ['order with a client id', order({ c: '0x00000000000000000000000000000001' }), null,
    ['0x41ae18e8239a56cacbc5dad94d45d0b747e5da11ad564077fcac71277a946e3', '0x3c61f667e747404fe7eea8f90ab0e76cc12ce60270438b2058324681a00116da', 27],
    ['0xeba0664bed2676fc4e5a743bf89e5c7501aa6d870bdb9446e122c9466c5cd16d', '0x7f3e74825c9114bc59086f1eebea2928c190fdfbfde144827cb02b85bbe90988', 28]],
  ['stop loss order', order({}, { trigger: { isMarket: true, triggerPx: '103', tpsl: 'sl' } }), null,
    ['0x98343f2b5ae8e26bb2587daad3863bc70d8792b09af1841b6fdd530a2065a3f9', '0x6b5bb6bb0633b710aa22b721dd9dee6d083646a5f8e581a20b545be6c1feb405', 27],
    ['0x971c554d917c44e0e1b6cc45d8f9404f32172a9d3b3566262347d0302896a2e4', '0x206257b104788f80450f8e786c329daa589aa0b32ba96948201ae556d5637eac', 28]],
  ['action for a vault', { type: 'dummy', num: 100000000000 }, VAULT,
    ['0x3c548db75e479f8012acf3000ca3a6b05606bc2ec0c29c50c515066a326239', '0x4d402be7396ce74fbba3795769cda45aec00dc3125a984f2a9f23177b190da2c', 28],
    ['0xe281d2fb5c6e25ca01601f878e4d69c965bb598b88fac58e475dd1f5e56c362b', '0x7ddad27e9a238d045c035bc606349d075d5c5cd00a6cd1da23ab5c39d4ef0f60', 27]],
]

for (const [name, action, vault, main, testnet] of cases)
  test(`signature matches the official SDK: ${name}`, async () => {
    for (const [network, want] of [['mainnet', main], ['testnet', testnet]] as const) {
      const s = await signTradingAction(wallet, action, 0, null, network, vault)
      expect([BigInt(s.r), BigInt(s.s), s.v]).toEqual([BigInt(want[0]), BigInt(want[1]), want[2]])
    }
  })

test('action hash matches production', () => {
  const action = { type: 'order', orders: [{ a: 4, b: true, p: '1670.1', s: '0.0147', r: false, t: { limit: { tif: 'Ioc' } } }], grouping: 'na' }
  expect(actionHash(action, 1677777606040, null)).toBe('0x0fcbeda5ae3c4950a548021552a4fea2226858c4453571bf3f24ba017eac2908')
})

test('expiry changes the hash', () => {
  expect(actionHash({ type: 'x' }, 1, 5)).not.toBe(actionHash({ type: 'x' }, 1, null))
})

test('account message signature matches the official SDK', async () => {
  const message = { hyperliquidChain: 'Testnet', destination: '0x5e9ee1089755c3435139848e47e6635505d5a13a', amount: '1', time: 1687816341423n }
  const s = splitSignature(await wallet.signTypedData(accountTypedData('UsdSend', message, 0x66eee) as never))
  expect(s).toEqual({
    r: '0x637b37dd731507cdd24f46532ca8ba6eec616952c56218baeff04144e4a77073',
    s: '0x11a6a24900e6e314136d2592e2f8d502cd89b7c15b198e1bee043c9589f9fad7',
    v: 27,
  })
})

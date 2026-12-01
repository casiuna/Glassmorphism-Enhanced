import { expect, test } from '@playwright/test'
import { mergeIpProfileTags, parseNodeIpProfile } from '../../src/utils/nodeIpProfile'

test('only IP score / type tags are replaced; others keep text, suffix and order', () => {
  expect(mergeIpProfileTags('ExampleHost<厂商>;IP:76;广播IP;core<jade>', 82, 'native')).toBe('ExampleHost<厂商>;core<jade>;IP:82;原生IP')
  expect(mergeIpProfileTags('RakSmart', 61, 'registered-elsewhere')).toBe('RakSmart;IP:61;广播IP')
  expect(mergeIpProfileTags('', 100, 'native')).toBe('IP:100;原生IP')
  expect(mergeIpProfileTags(null, null, null)).toBe('')
})

test('an unknown value leaves the existing tag of that kind untouched', () => {
  expect(mergeIpProfileTags('ExampleCloud<厂商>;IP:100;原生IP;家宽', 95, null)).toBe('ExampleCloud<厂商>;原生IP;家宽;IP:95')
  expect(mergeIpProfileTags('Alpha;IP:76;广播IP', null, 'native')).toBe('Alpha;IP:76;原生IP')
})

test('written tags round-trip through the card parser', () => {
  const tags = mergeIpProfileTags('ExampleHost<厂商>', 82, 'registered-elsewhere').split(';')
  expect(parseNodeIpProfile(tags)).toEqual({ score: 82, scoreLevel: 'good', type: '广播' })
})

test('无法判断 never replaces an existing type tag', () => {
  expect(mergeIpProfileTags('Alpha;IP:76;广播IP', 80, 'unknown')).toBe('Alpha;广播IP;IP:80')
})

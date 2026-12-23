/**
 * Whether a license file is one known license and nothing else, for the license a clip shows by name (src/short.ts).
 *
 * The whole file has to be accounted for: its title, copyright lines, the holder's name and spacing are taken out,
 * and what is left must be the license's own full text. Nothing here looks for words that would change a license, so
 * a term added in any words at all leaves the file without a name. An honest file worded in its own way does too.
 */
import { createHash } from 'node:crypto';

/** One word of a holder's name: a capital first, a joining word, or an address. A full stop only ends an abbreviation. */
const WORD = String.raw`(?:(?:Inc|Ltd|Co|Corp|Jr|St|Dr|\p{Lu})\.,?|[\p{Lu}\d][\p{L}\p{M}\d'’&+/-]*(?:\.[\p{L}\d]+)*,?|(?:and|of|the|to|de|van|von|der|del|la|di|da|by|other|its|individual|contributors|authors|developers|affiliates|project|&),?|<?[\w.+-]+@[\w-]+(?:\.[\w-]+)+>?,?|[(<]?https?:\/\/[^\s()<>]+[)>]?,?)`;
const NAME = `${WORD}(?: ${WORD}){0,11}`;
const YEARS = String.raw`\d{4}(?: ?[-–,] ?(?:\d{4}|\d{2}|present|Present))*,?`;
const BLANK = String.raw`<year> <copyright holders>|<year> <owner>\.?|\[yyyy\] \[name of copyright owner\]|\{yyyy\} \{name of copyright owner\}`;
const COPYRIGHT = new RegExp(String.raw`^(?:(?:[Cc]opyright|COPYRIGHT)(?: ?(?:\([cC]\)|©))?|\([cC]\)|©) (?:${BLANK}|(?:${YEARS} )?${NAME}\.?)(?: All rights reserved\.?)?$|^All rights reserved\.?$`, 'u');
/** Three words of capitals in a row are a license's own words ("COPYRIGHT HOLDERS BE LIABLE"), wherever its lines are broken. */
const CAPITALS = /(?:(?<![\p{L}\d])\p{Lu}{2,}(?![\p{L}\d])[ ,]*){3}/u;
/** The one place a license's own words name the holder. */
const NEITHER = new RegExp(`(Neither the names? of )${NAME}( nor the names of )`, 'u');

/** What is left of a file without its copyright lines, holder's name, spacing, capitals and the shape of its quotes. */
function rest(text: string): string {
  const lines = text.replace(/^\ufeff/, '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim());
  return lines.filter((l) => l && (CAPITALS.test(l) || !COPYRIGHT.test(l))).join(' ').replace(NEITHER, '$1the copyright holder$2')
    .replace(/[“”]|``|''/g, '"').replace(/’/g, "'").toLowerCase();
}

/** A whole text as a pattern: `{a|b}` is where honest copies differ, and everything else is to the letter. */
const whole = (title: string, text: string): RegExp => new RegExp(`^(?:(?:#+ )?\\(?(?:the )?(?:${title})\\)? )?${
  text.split(/(\{[^}]*\})/).map((part) => {
    const plain = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return part.startsWith('{') ? `(?:${part.slice(1, -1).split('|').map(plain).join('|')})` : plain(part);
  }).join('')}$`);

const BSD = (third: string): string => 'redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met: '
  + '{1. |(1) |* |- |}redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. '
  + '{2. |(2) |* |- |}redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution. '
  + `${third}this software is provided by the {copyright holders and contributors|author and contributors} "as is" and any express or implied warranties, including, but not limited to, the implied warranties of merchantability and fitness for a particular purpose are disclaimed. `
  + 'in no event shall the {copyright holder or contributors|copyright holders or contributors|copyright owner or contributors|author or contributors} be liable for any direct, indirect, incidental, special, exemplary, or consequential damages (including, but not limited to, procurement of substitute goods or services; loss of use, data, or profits; or business interruption) '
  + 'however caused and on any theory of liability, whether in contract, strict liability, or tort (including negligence or otherwise) arising in any way out of the use of this software, even if advised of the possibility of such damage.';

/** Each license by the names a plan may use for it: its text, or for the long ones the sha256 of what rest() leaves of a known copy. */
const LICENSES: { names: string[]; is: RegExp | string[] }[] = [
  { names: ['MIT'], is: whole('mit license(?: \\(mit\\))?', 'permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "software"), to deal in the software without restriction, '
    + 'including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the software, and to permit persons to whom the software is furnished to do so, subject to the following conditions: '
    + 'the above copyright notice and this permission notice {(including the next paragraph) |}shall be included in all copies or substantial portions of the software. '
    + 'the software is provided "as is", without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose and noninfringement. '
    + 'in no event shall the authors or copyright holders be liable for any claim, damages or other liability, whether in an action of contract, tort or otherwise, arising from, out of or in connection with the software or the use or other dealings in the software.') },
  { names: ['ISC'], is: whole('isc license(?: \\(isc\\))?', 'permission to use, copy, modify, {and/or|and} distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies. '
    + 'the software is provided "as is" and {the author disclaims|the authors disclaim|isc disclaims} all warranties with regard to this software including all implied warranties of merchantability and fitness. '
    + 'in no event shall {the author|the authors|isc} be liable for any special, direct, indirect, or consequential damages or any damages whatsoever resulting from loss of use, data or profits, '
    + 'whether in an action of contract, negligence or other tortious action, arising out of or in connection with the use or performance of this software.') },
  { names: ['BSD-2', 'BSD-2-Clause'], is: whole('bsd 2-clause license|bsd 2-clause "simplified" license|simplified bsd license', BSD('')) },
  { names: ['BSD-3', 'BSD-3-Clause'], is: whole('bsd 3-clause license|bsd 3-clause "new" or "revised" license|new bsd license', BSD('{3. |(3) |* |- |}neither the {name|names} of the copyright holder nor the names of {its|any|other} contributors may be used to endorse or promote products derived from this software without specific prior written permission. ')) },
  { names: ['Apache-2.0', 'Apache 2.0'], is: [
    '46be4098b02dc4768c48449a6772bb67ddd1405e98a63f14d65943e9c10b5a99', // the published text
    '95cef6332b35354c12f9d666ab9ff47002e6f7ef937924896882b2e0cdb7a0d6', // without its how-to at the end
    '5b0cc88e22a82040428fa64c42868c1cadfcba123b56128368d55e85b5b5b16f', // and without the line that ends its terms
    'b53bbcc3efa2773fa9c04ffce4d1841b5b1cf0e9cb473a5e59202dfbde898e70', // and without the letters of its lists
  ] },
  { names: ['MPL-2.0'], is: [
    'da4c44c6f085e773c147576dd132ed4985b336dca115e13d73555d0aaef1f87b', // the published text
    'ff2cdf42be92e5494108a9b5cd07e72be235341a1721ccb1e9c93853d7722943', // and as Debian ships it, a comma apart
  ] },
  { names: ['GPL-2.0'], is: [
    '715e1c1eaf0d6082be94b154c1d974d009fb9abe6c74bd9c81c5d293beed2d2b',
    '2502b7b491c63801778dd9ee6ae29aa1b21d6e015b2962b1ab3896a848199256',
  ] },
  { names: ['GPL-3.0'], is: [
    'a940f8703f522b73eef5b1fc3b5be717d765550c996e936053b7efeea56868d6',
    'c01528af24420266348e24a909d4211d29ccbb33fde26628c2b5d74e64e7b653',
  ] },
  { names: ['LGPL-2.1'], is: [
    '37bd9d988b41d57672f6b2e4f7cd311f343faec8ab156fff1cd532000cb4af7a',
    '7f7ab79a6cc61a43a7b215615c0b1f57159f28e8bd37915f9ab20a38b533aa49',
  ] },
  { names: ['LGPL-3.0'], is: [
    '22f5f292f534fcaad4fb93d88cecd685c1323a320102a890c14d620ed5faa343',
    '05cc862fc00ce683ae8dfbf48d85a2b015322d418bf7357b2eae225bf927841a',
  ] },
  { names: ['AGPL-3.0'], is: [
    'e464ac5a09c0ffa349e95eaebbd73e320e15af59f1d3cef3d3a7b8a56ae36e9d',
    'bc4056f5ea8c29d53d2ce8f1a1d143df43ab8638618178b1ca0e511edf07d6a8',
  ] },
];

/** The licenses that can be shown by name. */
export const LICENSE_NAMES = LICENSES.map((l) => l.names[0]!);
/** The name a plan's name for a license stands for, or null when it isn't one that can be checked. */
export const licenseNamed = (name: string): string | null => LICENSES.find((l) => l.names.includes(name))?.names[0] ?? null;
/** The sha256 a long license is known by. */
export const licensePrint = (text: string): string => createHash('sha256').update(rest(text)).digest('hex');
/** The one license a file is, whole; null when anything in it is left over, or it is none of these. */
export function licenseOf(text: string): string | null {
  const left = rest(text), print = licensePrint(text);
  return LICENSES.find((l) => (Array.isArray(l.is) ? l.is.includes(print) : l.is.test(left)))?.names[0] ?? null;
}

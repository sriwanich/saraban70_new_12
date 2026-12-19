/**
 * Thai Numeral & Text Conversion Utilities
 */

const THAI_DIGITS = ['๐', '๑', '๒', '๓', '๔', '๕', '๖', '๗', '๘', '๙'];
const ARABIC_DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

/**
 * แปลงเลขอารบิกในข้อความเป็นเลขไทย
 */
export function toThaiNumerals(text: string | number | null | undefined): string {
  if (text === null || text === undefined) return '';
  return String(text).replace(/[0-9]/g, (digit) => THAI_DIGITS[parseInt(digit, 10)]);
}

/**
 * แปลงเลขไทยในข้อความเป็นเลขอารบิก
 */
export function toArabicNumerals(text: string | number | null | undefined): string {
  if (text === null || text === undefined) return '';
  return String(text).replace(/[๐-๙]/g, (char) => {
    const idx = THAI_DIGITS.indexOf(char);
    return idx !== -1 ? String(idx) : char;
  });
}

/**
 * แปลงตัวเลขตามการตั้งค่า switch useThaiNumerals
 */
export function formatNumeral(text: string | number | null | undefined, useThai: boolean = true): string {
  if (text === null || text === undefined) return '';
  return useThai ? toThaiNumerals(text) : toArabicNumerals(text);
}

/**
 * แมปชื่อเดือนภาษาไทย
 */
export const THAI_MONTH_NAMES = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'
];

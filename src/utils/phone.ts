/**
 * Shared phone number and customer ID normalization & validation helpers.
 */

const MOBILE_PHONE_ROUTE_CATEGORIES = new Set(['pulsa', 'data', 'telpon', 'ewallet'])

/**
 * Check whether a route or product category uses an Indonesian mobile number (08...),
 * where leading country code `62` should be normalized to `0`.
 * Meter/customer ID categories (pln, pdam, bpjs, internet, etc.) must return false.
 */
export function isPhoneNumberCategory(category?: string): boolean {
  if (!category) return false
  const catLower = category.trim().toLowerCase()
  if (MOBILE_PHONE_ROUTE_CATEGORIES.has(catLower)) return true
  if (catLower.includes('pulsa')) return true
  if (catLower.includes('data') && !catLower.includes('pasca')) return true
  if (catLower.includes('telpon') || catLower.includes('sms')) return true
  return false
}

/**
 * Strip all non-digit characters and, when `convertCountryCode` is true,
 * convert an Indonesian country-code prefix (`+62...` / `62...`) to `0...`.
 */
export function normalizePhone(raw: string, convertCountryCode = true): string {
  const digits = String(raw || '').trim().replace(/\D/g, '')
  if (convertCountryCode && digits.startsWith('62')) {
    return '0' + digits.slice(2)
  }
  return digits
}

/**
 * Normalize a customer number according to category rules:
 * - Phone categories (`pulsa`, `data`, `telpon`, `ewallet`): digits only + leading `62` -> `0`.
 * - Non-phone categories (`pln`, `pdam`, `bpjs`, internet, etc.): digits only, prefix preserved.
 */
export function normalizeCustomerNo(raw: string, category?: string): string {
  return normalizePhone(raw, isPhoneNumberCategory(category))
}

/**
 * Normalize `<input>` content while preserving the user's caret position.
 */
export function normalizeInputWithCursor(
  rawValue: string,
  selectionStart: number | null,
  convertCountryCode: boolean
): { value: string; cursor: number | null } {
  const rawStr = String(rawValue || '')
  const normalized = normalizePhone(rawStr, convertCountryCode)

  if (selectionStart === null) {
    return { value: normalized, cursor: null }
  }

  const rawDigits = rawStr.replace(/\D/g, '')
  const digitsBeforeCursor = rawStr.slice(0, selectionStart).replace(/\D/g, '')

  let nextCursor = digitsBeforeCursor.length
  if (convertCountryCode && rawDigits.startsWith('62') && digitsBeforeCursor.length >= 2) {
    // Leading '62' (2 digits) collapsed into '0' (1 digit)
    nextCursor = digitsBeforeCursor.length - 1
  }

  nextCursor = Math.max(0, Math.min(normalized.length, nextCursor))
  return { value: normalized, cursor: nextCursor }
}

/**
 * Apply input normalization synchronously to an `<input>` element from an `@input` event
 * while preserving caret position, returning the clean value for reactive state.
 */
export function applyNormalizedInputEvent(event: Event, convertCountryCode: boolean): string {
  const input = event.target as HTMLInputElement | null
  if (!input) return ''

  const rawValue = input.value
  const { value: normalized, cursor } = normalizeInputWithCursor(
    rawValue,
    input.selectionStart,
    convertCountryCode
  )

  if (input.value !== normalized) {
    input.value = normalized
    if (cursor !== null) {
      try {
        input.setSelectionRange(cursor, cursor)
      } catch {
        // Ignore selection errors on unsupported input types
      }
    }
  }

  return normalized
}

/**
 * Validate normalized phone number or customer ID based on category.
 */
export function validateCustomerNo(
  phone: string,
  category?: string,
  emptyMessage = 'Silakan isi Nomor Handphone atau ID Pelanggan terlebih dahulu!'
): string | null {
  const normalized = normalizeCustomerNo(phone, category)
  if (!normalized) return emptyMessage

  if (isPhoneNumberCategory(category)) {
    if (normalized.length < 10 || normalized.length > 13) {
      return 'Nomor HP harus 10-13 digit'
    }
    if (!normalized.startsWith('08')) {
      return 'Nomor HP harus diawali 08'
    }
  }
  return null
}

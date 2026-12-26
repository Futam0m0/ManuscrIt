/**
 * Tests for the verification-mode storage guard in `storageDir.ts`.
 *
 * Run with `npm test`. The module is Electron-free and storage-free - it takes the Documents
 * path, an environment object, the development flag and the launch signals as plain values - so
 * the whole redirect rule is checked against injected inputs. No application is launched and the
 * developer machine's real `Documents` note library is never read, seeded or written.
 *
 * `storageDir.ts` imports nothing at runtime, so Node can load it directly with its TypeScript
 * type stripping.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveStorageBaseDir,
  isDevelopmentLaunch,
  isPackagedBuild,
  VERIFY_MODE_ENV,
  STORAGE_DIR_ENV
} from './storageDir.ts'

const DOCUMENTS = 'C:\\Users\\Someone\\Documents'
const THROWAWAY = 'C:\\Users\\Someone\\ManuscrIt\\.verify-storage-startup-restore'
/** A development launch runs from the project directory. */
const DEV_APP_PATH = 'C:\\Users\\Someone\\ManuscrIt'
/** A shipped build runs from inside an `app.asar` archive. */
const PACKAGED_APP_PATH = 'C:\\Program Files\\Medieval Sticky Notes\\resources\\app.asar'

/** A verification environment: the marker plus the throwaway folder. */
const verifying = { [VERIFY_MODE_ENV]: '1', [STORAGE_DIR_ENV]: THROWAWAY }

/* --------------------------------------------------- verification mode honoured */

test('a declared development verification run uses the isolated MSN_STORAGE_DIR', () => {
  const base = resolveStorageBaseDir({ documents: DOCUMENTS, env: verifying, development: true })
  assert.equal(base, THROWAWAY)
})

/* --------------------------------------------------- verification mode required */

test('without the verification marker MSN_STORAGE_DIR is ignored', () => {
  const base = resolveStorageBaseDir({
    documents: DOCUMENTS,
    env: { [STORAGE_DIR_ENV]: THROWAWAY },
    development: true
  })
  assert.equal(base, DOCUMENTS, 'an inherited MSN_STORAGE_DIR must not redirect an ordinary launch')
})

test('a verification marker with an unexpected value does not unlock the override', () => {
  for (const value of ['0', 'true', '', 'yes']) {
    const base = resolveStorageBaseDir({
      documents: DOCUMENTS,
      env: { [VERIFY_MODE_ENV]: value, [STORAGE_DIR_ENV]: THROWAWAY },
      development: true
    })
    assert.equal(base, DOCUMENTS, `MSN_VERIFY_MODE=${JSON.stringify(value)} must not unlock the override`)
  }
})

/* --------------------------------------------------- packaged builds never redirect */

test('a packaged build ignores both environment variables', () => {
  const base = resolveStorageBaseDir({ documents: DOCUMENTS, env: verifying, development: false })
  assert.equal(base, DOCUMENTS, 'a packaged release always writes to the real Documents folder')
})

test('a packaged build with an unexpected defaultApp is still not a development launch', () => {
  // The contradictory case the correction targets: a shipped build that reports
  // `process.defaultApp === true` (as if a path were handed to the default Electron executable)
  // *and* `app.isPackaged === true`. The verification marker is set and MSN_STORAGE_DIR names a
  // throwaway folder, yet packaged status must win, so the override must be refused.
  const development = isDevelopmentLaunch({
    defaultApp: true,
    isPackaged: true,
    appPath: PACKAGED_APP_PATH
  })
  assert.equal(development, false, 'a packaged build is never a development launch')
  const base = resolveStorageBaseDir({ documents: DOCUMENTS, env: verifying, development })
  assert.equal(base, DOCUMENTS, 'a packaged build must use Documents even with the verification env set')
})

/* --------------------------------------------------- normal resolution */

test('a normal launch resolves to the Documents directory', () => {
  const base = resolveStorageBaseDir({ documents: DOCUMENTS, env: {}, development: true })
  assert.equal(base, DOCUMENTS)
})

test('a declared verification run with no usable override falls back to Documents', () => {
  for (const env of [
    { [VERIFY_MODE_ENV]: '1' }, // no MSN_STORAGE_DIR at all
    { [VERIFY_MODE_ENV]: '1', [STORAGE_DIR_ENV]: '' }, // empty override
    { [VERIFY_MODE_ENV]: '1', [STORAGE_DIR_ENV]: undefined } // present but undefined
  ]) {
    const base = resolveStorageBaseDir({ documents: DOCUMENTS, env, development: true })
    assert.equal(base, DOCUMENTS)
  }
})

/* --------------------------------------------------- development detection */

test('isPackagedBuild is decided by the application path, not app.isPackaged', () => {
  // app.isPackaged is `true` for a development launch on this Electron version, so the packaged
  // decision has to come from the app path instead.
  assert.equal(isPackagedBuild({ defaultApp: true, isPackaged: true, appPath: DEV_APP_PATH }), false)
  assert.equal(isPackagedBuild({ defaultApp: false, isPackaged: false, appPath: PACKAGED_APP_PATH }), true)
})

test('isPackagedBuild recognises only a genuine app.asar path component', () => {
  // A whole-segment, case-insensitive check: the final path component must *be* `app.asar`. A
  // substring test would wrongly accept `myapp.asar` / `app.asar-backup`, and a case-sensitive
  // test would wrongly reject the `APP.ASAR` casing variant (Windows paths are case-insensitive).
  const cases = [
    ['C:\\App\\resources\\app.asar', true],
    ['C:\\App\\resources\\APP.ASAR', true],
    ['C:\\App\\resources\\myapp.asar', false],
    ['C:\\App\\resources\\app.asar-backup', false],
    ['C:\\Projects\\MedievalStickyNotes', false]
  ]
  for (const [appPath, expected] of cases) {
    assert.equal(isPackagedBuild({ defaultApp: false, isPackaged: true, appPath }), expected, appPath)
  }
})

test('isDevelopmentLaunch accepts a default-app launch even when app.isPackaged is true', () => {
  // The observed Electron 45.8.1 case: `electron .` reports isPackaged === true AND
  // defaultApp === true but runs from the project directory, so it must still count as a
  // development launch (otherwise the harness would lose its throwaway folder).
  assert.equal(
    isDevelopmentLaunch({ defaultApp: true, isPackaged: true, appPath: DEV_APP_PATH }),
    true
  )
})

test('isDevelopmentLaunch rejects a packaged launch with no default-app marker', () => {
  assert.equal(
    isDevelopmentLaunch({ defaultApp: false, isPackaged: true, appPath: PACKAGED_APP_PATH }),
    false
  )
})

test('isDevelopmentLaunch accepts an unpackaged launch as a fallback', () => {
  assert.equal(
    isDevelopmentLaunch({ defaultApp: false, isPackaged: false, appPath: DEV_APP_PATH }),
    true
  )
})

test('a packaged build reported by isDevelopmentLaunch cannot be redirected', () => {
  const development = isDevelopmentLaunch({
    defaultApp: false,
    isPackaged: true,
    appPath: PACKAGED_APP_PATH
  })
  const base = resolveStorageBaseDir({ documents: DOCUMENTS, env: verifying, development })
  assert.equal(base, DOCUMENTS)
})

/* --------------------------------------------------- harness isolation is preserved */

test('the harness development launch still uses isolated storage', () => {
  // §5 of the correction brief: a real harness launches `electron .`, i.e. (defaultApp: true,
  // isPackaged: true) from the project directory. That must remain a development launch, so its
  // declared verification run still lands in the throwaway folder and never in Documents.
  const development = isDevelopmentLaunch({
    defaultApp: true,
    isPackaged: true,
    appPath: DEV_APP_PATH
  })
  assert.equal(development, true)
  const base = resolveStorageBaseDir({ documents: DOCUMENTS, env: verifying, development })
  assert.equal(base, THROWAWAY)
})

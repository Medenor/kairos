import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'

const READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK

function unsafeSource() {
  return Object.assign(new Error('Unsafe source file'), { code: 'UNSAFE_SOURCE' })
}

export async function assertDirectory(path, { privateDirectory = false } = {}) {
  const stat = await lstat(path)
  if (!stat.isDirectory() || await realpath(path) !== path) throw unsafeSource()
  if (privateDirectory && process.platform !== 'win32' && (stat.mode & 0o077) !== 0) throw unsafeSource()
}

export async function openRegular(root, path) {
  const relativePath = relative(root, path)
  if (!relativePath || isAbsolute(relativePath) || relativePath.split(sep)[0] === '..') throw unsafeSource()

  const expected = await lstat(path)
  if (!expected.isFile() || await realpath(path) !== path) throw unsafeSource()
  const file = await open(path, READ_FLAGS)
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.dev !== expected.dev || stat.ino !== expected.ino ||
        await realpath(path) !== path) throw unsafeSource()
    return { file, stat }
  } catch (error) {
    await file.close()
    throw error
  }
}

export function sourceFailure(error) {
  return error.code === 'ENOENT' ? 'missing' : 'unreadable'
}

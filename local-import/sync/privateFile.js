// Files the sync keeps on this machine are private: mode 0600, in a directory created as 0700. They are
// written to a temporary file next to the target and renamed over it, so a crash never leaves half a file.
import { chmod, mkdir, rename, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export async function writePrivateFile(file, text) {
  const directory = dirname(file)
  const existed = await stat(directory).then(() => true, () => false)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  if (!existed) await chmod(directory, 0o700)
  const temporary = `${file}.${process.pid}.tmp`
  await writeFile(temporary, text, { mode: 0o600 })
  await chmod(temporary, 0o600)
  await rename(temporary, file)
}

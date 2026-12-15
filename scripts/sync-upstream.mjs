// 同步上游最新稳定 tag 到当前分支，并自动处理固定会出现的两个文件冲突。
//
// 冲突原因：fork 品牌信息（包名、仓库地址等）以提交形式写在 package.json /
// package-lock.json 头部，与上游每次发版修改的 version / versionCode 行相邻，
// git 对相邻行的改动一律判冲突。这两个文件冲突时直接取上游版本，品牌信息由
// scripts/rebrand-fork.mjs 在下一步重新写入；其他文件出现冲突说明有需要
// 人工处理的分叉，必须失败退出。
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'

const UPSTREAM_REMOTE = 'upstream'
const UPSTREAM_URL = 'https://github.com/lyswhut/lx-music-mobile.git'
const EXPECTED_CONFLICT_FILES = ['package.json', 'package-lock.json']

const git = (args, { capture = false } = {}) => {
  const stdout = execFileSync('git', args, {
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  })
  return capture ? stdout : ''
}

const ensureUpstreamRemote = () => {
  try {
    git(['remote', 'get-url', UPSTREAM_REMOTE], { capture: true })
  } catch {
    git(['remote', 'add', UPSTREAM_REMOTE, UPSTREAM_URL])
  }
}

const findLatestStableTag = () => git(['ls-remote', '--tags', '--refs', UPSTREAM_REMOTE], { capture: true })
  .split('\n')
  .map(line => line.slice(line.indexOf('refs/tags/') + 'refs/tags/'.length).trim())
  .filter(tag => /^v\d+\.\d+\.\d+$/.test(tag))
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  .pop()

const mergeUpstreamTag = tag => {
  try {
    git(['merge', '--no-edit', tag])
    return
  } catch (err) {
    if (err.status == null) throw err
  }

  const unmerged = git(['diff', '--name-only', '--diff-filter=U'], { capture: true })
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
  if (unmerged.length === 0) throw new Error(`git merge ${tag} failed without conflicts`)

  console.log(`Merge conflicts in: ${unmerged.join(', ')}`)
  const unexpected = unmerged.filter(name => !EXPECTED_CONFLICT_FILES.includes(name))
  if (unexpected.length > 0) {
    throw new Error(`Unhandled conflict in ${unexpected.join(', ')}; manual sync required`)
  }

  for (const file of unmerged) {
    git(['checkout', '--theirs', '--', file])
  }
  git(['add', ...unmerged])
  git(['commit', '--no-edit'])
  console.log(`Took upstream copies to resolve: ${unmerged.join(', ')}`)
}

const main = () => {
  ensureUpstreamRemote()
  git(['fetch', UPSTREAM_REMOTE, '--force', '--tags'])

  const tag = findLatestStableTag()
  if (!tag) {
    console.error('No stable upstream tag found')
    process.exit(1)
  }
  console.log(`Latest upstream stable tag: ${tag}`)

  git(['fetch', '--force', UPSTREAM_REMOTE, `refs/tags/${tag}:refs/tags/${tag}`])
  mergeUpstreamTag(tag)

  if (process.env.GITHUB_ENV) {
    appendFileSync(process.env.GITHUB_ENV, `LATEST_UPSTREAM_TAG=${tag}\n`)
  }
  console.log(`Synced upstream tag ${tag}`)
}

main()

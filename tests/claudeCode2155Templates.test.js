/**
 * CLI 2.1.355 常量轮回归：system 模板 / beta 档位 / 版本基线 与真实抓包逐字对齐。
 * 抓包来源：43.110:/root/claude-proxy/capture/ad34b2cb-…（cli 交互，0059 side-query / 0060 主轮）
 *          与 2f0330e7-…（sdk-cli，0048）；fixture 见 tests/fixtures/cli-2155-templates.json。
 * 模板中的私有/动态段（session bullets、memory 目录、尾部 token 标记）以 __PLACEHOLDER__ 覆盖，
 * 与 11-17 的掩码设计一致；相似度函数会对输入做同样掩码，故原始抓包文本应得 1.0。
 */
const contents = require('../src/utils/contents')
const identity = require('../src/utils/claudeCodeIdentity')
const fixture = require('./fixtures/cli-2155-templates.json')

describe('CLI 2.1.355 constants alignment', () => {
  it('version baseline is 2.1.355', () => {
    expect(identity.VERSION).toBe('2.1.355')
  })

  it('harness system[2] matches captured 2025-char text exactly', () => {
    const r = contents.bestSimilarityByTemplates(fixture.harness)
    expect(r.templateId).toBe('claudeCodeHarnessPrompt')
    expect(r.bestScore).toBeGreaterThanOrEqual(0.999)
  })

  it('guidance system[3] matches both cli (5905) and sdk-cli (5641) captures', () => {
    for (const key of ['guidance_cli', 'guidance_sdk']) {
      const r = contents.bestSimilarityByTemplates(fixture[key])
      expect(r.templateId).toBe('claudeCodeSessionGuidancePrompt')
      expect(r.bestScore).toBeGreaterThanOrEqual(0.999)
    }
  })

  it('side-query system[2] (3159 chars) is recognized', () => {
    const r = contents.bestSimilarityByTemplates(fixture.sidequery_system[2])
    expect(r.templateId).toBe('claudeCodeSideQueryPrompt')
    expect(r.bestScore).toBeGreaterThanOrEqual(0.999)
  })

  it('cli main beta order stays verbatim-identical to capture', () => {
    const id = identity.buildIdentity({
      headers: { 'user-agent': 'claude-cli/2.1.355 (external, cli)' },
      requestClass: 'main'
    })
    expect(id.betaOrder.join(',')).toBe(fixture.beta_cli_main)
  })

  it('auxiliary/side-query beta list equals the 14-flag capture', () => {
    const id = identity.buildIdentity({
      headers: { 'user-agent': 'claude-cli/2.1.355 (external, cli)' },
      requestClass: 'auxiliary'
    })
    expect(id.betaOrder.join(',')).toBe(fixture.beta_aux)
    expect(identity.CLI_AUXILIARY_BETAS).toHaveLength(14)
  })

  it('templates keep private/dynamic segments masked', () => {
    const text = contents.promptMap.claudeCodeSessionGuidancePrompt
    expect(text).toContain('__PLACEHOLDER__')
    expect(text).not.toContain('/root/.claude/projects/')
    expect(text.match(/__PLACEHOLDER__/g)).toHaveLength(3)
  })
})

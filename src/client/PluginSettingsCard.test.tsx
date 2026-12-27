// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BooleanField, ChoiceField, PluginSettingsCard, ValueField } from './PluginSettingsCard.tsx'
import type { CardShell } from './settings-form.ts'

const COPY: Record<string, string> = {
  cardTitle: '测试卡标题',
  cardDesc: '卡片副标题静态说明',
  cardDescFull: '卡片副标题完整说明',
  'settings.collapse': '收起设置',
  'settings.expand': '展开设置',
  'settings.notExposed': '未开放设置',
  'settings.readOnly': '设置只读',
  'settings.saveFailed': '保存失败',
}

const t = (key: string): string => COPY[key] ?? key

const shell: CardShell = {
  available: true,
  exposed: true,
  writable: true,
  dirty: false,
  invalid: false,
  saving: false,
  failed: false,
}

function fieldBase(overrides: Record<string, unknown> = {}) {
  return {
    id: 'field-value',
    label: '字段标签',
    hint: '字段静态提示',
    text: '10',
    overridden: false,
    invalid: false,
    overriddenLabel: '已修改',
    resetLabel: '恢复默认',
    invalidLabel: '输入无效',
    disabled: false,
    onEdit: vi.fn(),
    onReset: vi.fn(),
    ...overrides,
  }
}

function expectNotNested(trigger: HTMLElement): void {
  expect(trigger.parentElement?.closest('button')).toBeNull()
  expect(trigger.closest('label')).toBeNull()
  expect(trigger.parentElement?.closest('label')).toBeNull()
}

afterEach(() => {
  cleanup()
})

describe('PluginSettingsCard header inline subtitle', () => {
  it('keeps the collapsible card subtitle inline with no header question-mark trigger', () => {
    const { container } = render(
      <PluginSettingsCard
        t={t}
        titleKey="cardTitle"
        descriptionKey="cardDesc"
        descriptionTitleKey="cardDescFull"
        state={shell}
        onSave={() => {}}
        onDiscard={() => {}}
        defaultOpen={false}
      >
        <div>卡片正文</div>
      </PluginSettingsCard>,
    )

    expect(screen.getByTitle('卡片副标题完整说明').textContent).toBe('卡片副标题静态说明')
    expect(screen.queryByRole('button', { name: '? 测试卡标题' })).toBeNull()
    expect(container.querySelectorAll('button button')).toHaveLength(0)

    const toggle = screen.getByRole('button', { name: '展开设置: 测试卡标题' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: '收起设置: 测试卡标题' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('keeps the alwaysOpen subtitle inline beside headerAction without adding a help trigger', () => {
    render(
      <PluginSettingsCard
        t={t}
        titleKey="cardTitle"
        descriptionKey="cardDesc"
        state={shell}
        onSave={() => {}}
        onDiscard={() => {}}
        alwaysOpen
        headerAction={<button type="button">头部开关</button>}
      >
        <div>卡片正文</div>
      </PluginSettingsCard>,
    )

    expect(screen.getByText('卡片副标题静态说明').textContent).toBe('卡片副标题静态说明')
    expect(screen.queryByRole('button', { name: /收起设置|展开设置/ })).toBeNull()
    expect(screen.queryByRole('button', { name: '? 测试卡标题' })).toBeNull()
    expect(screen.getByRole('button', { name: '头部开关' })).toBeTruthy()
  })
})

describe('field help bubbles', () => {
  it('ValueField hides hint text until help opens and shows invalidLabel in the body', () => {
    const view = render(<ValueField {...fieldBase()} />)
    expect(screen.queryByText('字段静态提示')).toBeNull()
    expect(screen.queryByRole('tooltip')).toBeNull()
    expect(view.container.querySelector('p')).toBeNull()

    const trigger = screen.getByRole('button', { name: '? 字段标签' })
    expectNotNested(trigger)
    fireEvent.click(trigger)
    expect(screen.getByRole('tooltip').textContent).toBe('字段静态提示')
    fireEvent.click(trigger)

    view.rerender(<ValueField {...fieldBase({ invalid: true, invalidLabel: '数字越界错误' })} />)
    expect(screen.getByText('数字越界错误')).toBeTruthy()
    expect(screen.getByText('数字越界错误').tagName).toBe('P')
    expect(screen.queryByText('字段静态提示')).toBeNull()
  })

  it('BooleanField and ChoiceField move hints to the label bubble and keep invalidLabel visible', () => {
    const boolView = render(
      <BooleanField
        {...fieldBase({ id: 'bool-1', label: '布尔字段', hint: '布尔静态说明' })}
        inheritLabel="默认"
        onLabel="开"
        offLabel="关"
      />,
    )
    expect(screen.queryByText('布尔静态说明')).toBeNull()
    expect(boolView.container.querySelector('p')).toBeNull()
    const boolTrigger = screen.getByRole('button', { name: '? 布尔字段' })
    expectNotNested(boolTrigger)
    fireEvent.click(boolTrigger)
    expect(screen.getByRole('tooltip').textContent).toBe('布尔静态说明')
    boolView.unmount()

    const choiceView = render(
      <ChoiceField
        {...fieldBase({ id: 'choice-1', label: '选择字段', hint: '选择静态说明', invalid: true, invalidLabel: '选择无效' })}
        inheritLabel="默认"
        choices={[{ value: 'a', label: '选项 A' }]}
      />,
    )
    expect(screen.queryByText('选择静态说明')).toBeNull()
    expect(screen.getByText('选择无效').tagName).toBe('P')
    const choiceTrigger = screen.getByRole('button', { name: '? 选择字段' })
    expectNotNested(choiceTrigger)
    fireEvent.click(choiceTrigger)
    expect(screen.getByRole('tooltip').textContent).toBe('选择静态说明')
    expect(screen.getByText('选择无效').tagName).toBe('P')
    choiceView.unmount()
  })
})

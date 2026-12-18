import { inject, type ComputedRef, type InjectionKey, type Ref } from 'vue'
import type { RouteLocationRaw } from 'vue-router'

/** One stage of the guided report builder for a single patient examination. */
export type ReportBuilderStage = {
  label: string
  /** Route path of the stage, used to detect the current stage. */
  path: string
  /** Navigation target including the reporting context query. */
  target: RouteLocationRaw
  disabled: boolean
  /** Short German status shown below the stage label. */
  status: string
}

export type ReportBuilderContext = {
  stages: ComputedRef<ReportBuilderStage[]>
  technicalDetails: Readonly<Ref<boolean>>
}

// The shell owns AI generation. The editor supplies its toolbar location while mounted.
export const reportAiTargetKey: InjectionKey<Ref<HTMLElement | null>> = Symbol('report-ai-target')

export const reportBuilderContextKey: InjectionKey<ReportBuilderContext> =
  Symbol('report-builder-context')

export function useReportBuilderContext(): ReportBuilderContext {
  const context = inject(reportBuilderContextKey, null)
  if (!context) {
    throw new Error('ReportBuilderPage must be rendered inside the reporting shell.')
  }
  return context
}

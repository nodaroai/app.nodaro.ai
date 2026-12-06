import { useEffect, useId, useRef, useState, type ChangeEvent, type ReactNode } from "react"
import { Checkbox } from "@/components/ui/checkbox"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { cn } from "@/lib/utils"
import type { PanelField } from "@/ee/lib/admin-panels-types"
import { NumberControl, optionsOf, SelectControl, TextControl } from "./panel-controls"
import { acceptsFile, maxBytesOf, readFileText, sentBytesOf } from "./panel-file"
import { isFileValue, textOf, type FieldValue, type PanelFileValue } from "./panel-values"
import { CONTROL, FOCUS_RING, LABEL_TEXT as LABEL, MUTED_TEXT, type PanelChrome } from "./panel-style"

export interface PanelFieldProps {
  readonly field: PanelField
  readonly value: FieldValue | undefined
  readonly onChange: (name: string, value: FieldValue) => void
  /** A file field's file was read (or taken away: null). */
  readonly onFile: (name: string, file: PanelFileValue | null) => void
  readonly dir: "rtl" | "ltr"
  readonly chrome: PanelChrome
}

/** A select, number or text field beside its own label. */
function LabelledControl({ field, children }: { readonly field: PanelField; readonly children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={id} className={LABEL}>
        {field.label}
      </label>
      {children(id)}
    </div>
  )
}

function SelectField({ field, value, onChange }: PanelFieldProps & { field: Extract<PanelField, { kind: "select" }> }) {
  return <LabelledControl field={field}>{(id) => <SelectControl id={id} field={field} value={value} onChange={onChange} className="min-w-48" />}</LabelledControl>
}

function NumberField({ field, value, onChange }: PanelFieldProps & { field: Extract<PanelField, { kind: "number" }> }) {
  return <LabelledControl field={field}>{(id) => <NumberControl id={id} field={field} value={value} onChange={onChange} className="w-32" />}</LabelledControl>
}

function TextField({ field, value, onChange }: PanelFieldProps & { field: Extract<PanelField, { kind: "text" }> }) {
  return <LabelledControl field={field}>{(id) => <TextControl id={id} field={field} value={value} onChange={onChange} className="w-56" />}</LabelledControl>
}

function CheckboxField({ field, value, onChange }: PanelFieldProps & { field: Extract<PanelField, { kind: "checkbox" }> }) {
  const id = useId()
  const noteId = useId()
  const hasNote = typeof field.note === "string" && field.note !== ""
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1">
      <Checkbox
        id={id}
        className={cn("size-5", FOCUS_RING)}
        checked={value === true}
        aria-describedby={hasNote ? noteId : undefined}
        onCheckedChange={(checked) => onChange(field.name, checked === true)}
      />
      <label htmlFor={id} className={cn(LABEL, "flex min-h-11 cursor-pointer items-center")}>
        {field.label}
      </label>
      {hasNote && (
        <span id={noteId} className={cn("text-sm", MUTED_TEXT)}>
          {field.note}
        </span>
      )}
    </div>
  )
}

function RadioField({ field, value, onChange, dir }: PanelFieldProps & { field: Extract<PanelField, { kind: "radio" }> }) {
  const legendId = useId()
  const base = useId()
  const selected = textOf(value)
  return (
    <fieldset className="flex w-full min-w-0 flex-col gap-3 border-0 p-0">
      <legend id={legendId} className={cn(LABEL, "mb-2 font-medium")}>
        {field.label}
      </legend>
      <RadioGroup dir={dir} aria-labelledby={legendId} value={selected} onValueChange={(next) => onChange(field.name, next)} className="flex flex-col gap-3">
        {optionsOf(field).map((option, i) => {
          const itemId = `${base}-${i}`
          const isSelected = option.value === selected
          return (
            <label
              key={option.value}
              htmlFor={itemId}
              className={cn(
                "flex min-h-11 cursor-pointer items-start gap-3 rounded-[10px] px-4 py-3.5",
                isSelected ? "border-2 border-[#1F4FB8] bg-[#F5F8FF] dark:border-blue-400 dark:bg-blue-950/40" : "border border-[#C9CED6] dark:border-zinc-700",
              )}
            >
              <RadioGroupItem id={itemId} value={option.value} className={cn("mt-1 size-[18px]", FOCUS_RING)} />
              <span className="flex flex-col gap-1">
                <span className="text-base font-medium">{option.label}</span>
                {typeof option.note === "string" && option.note !== "" && <span className={cn("text-[15px] leading-normal", MUTED_TEXT)}>{option.note}</span>}
              </span>
            </label>
          )
        })}
      </RadioGroup>
    </fieldset>
  )
}

/** The byte-order mark a UTF-8 file may start with: dropped from its text. */
const UTF8_MARK_BYTES = 3

/**
 * A file the admin picks, read as UTF-8 text and kept for the next request
 * (picking one sends nothing). A file larger than the field's `maxBytes` (as
 * the text takes it in the request), of a type its `accept` does not list, or
 * not in UTF-8, is not read, and the field says why beside it.
 */
function FileField({ field, value, onFile, chrome }: PanelFieldProps & { field: Extract<PanelField, { kind: "file" }> }) {
  const id = useId()
  const noteId = useId()
  const problemId = useId()
  const input = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const picked = isFileValue(value) ? value : null
  const max = maxBytesOf(field)
  const accept = typeof field.accept === "string" && field.accept.trim() !== "" ? field.accept : undefined
  const hasNote = typeof field.note === "string" && field.note !== ""
  // A view that answers a button shows the field empty: so does the input.
  useEffect(() => {
    if (!picked && input.current) input.current.value = ""
  }, [picked])
  const refuse = (target: HTMLInputElement, why: string) => {
    target.value = ""
    setProblem(why)
    onFile(field.name, null)
  }
  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const target = e.currentTarget
    const file = target.files?.[0]
    setProblem(null)
    if (!file) {
      onFile(field.name, null)
      return
    }
    if (!acceptsFile(accept, file)) return refuse(target, chrome.fileWrongType(accept ?? ""))
    const tooBig = chrome.fileTooBig(chrome.bytes(max))
    // Larger than the limit already: not read at all (its text cannot take less, but for a mark of a few bytes).
    if (file.size > max + UTF8_MARK_BYTES) return refuse(target, tooBig)
    const read = await readFileText(file)
    if ("refused" in read) return refuse(target, read.refused === "not-utf8" ? chrome.fileNotUtf8 : chrome.fileUnreadable)
    // What counts is what the text takes in the request.
    if (sentBytesOf(read.text) > max) return refuse(target, tooBig)
    onFile(field.name, { fileName: file.name, bytes: file.size, text: read.text })
  }
  const described = [hasNote ? noteId : null, problem ? problemId : null].filter(Boolean).join(" ") || undefined
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className={LABEL}>
          {field.label}
        </label>
        <input
          ref={input}
          id={id}
          type="file"
          accept={accept}
          aria-describedby={described}
          aria-invalid={problem ? true : undefined}
          onChange={(e) => void pick(e)}
          className={cn(CONTROL, FOCUS_RING, "py-2 text-[15px] file:me-3 file:rounded-md file:border-0 file:bg-[#E8EEFB] file:px-3 file:py-1 file:text-[#1A44A3]")}
        />
      </div>
      {hasNote && (
        <span id={noteId} className={cn("text-sm", MUTED_TEXT)}>
          {field.note}
        </span>
      )}
      {picked && <span className={cn("text-sm", MUTED_TEXT)}>{chrome.fileChosen(picked.fileName, chrome.bytes(picked.bytes))}</span>}
      <span id={problemId} role="alert" className="text-sm text-[#B42318] empty:hidden dark:text-red-400">
        {problem}
      </span>
    </div>
  )
}

/** One field of a `fields` block. A kind the host does not know renders nothing. */
export function PanelFieldInput(props: PanelFieldProps) {
  const { field } = props
  switch (field.kind) {
    case "select":
      return <SelectField {...props} field={field} />
    case "number":
      return <NumberField {...props} field={field} />
    case "text":
      return <TextField {...props} field={field} />
    case "checkbox":
      return <CheckboxField {...props} field={field} />
    case "radio":
      return <RadioField {...props} field={field} />
    case "file":
      return <FileField {...props} field={field} />
    default:
      return null
  }
}

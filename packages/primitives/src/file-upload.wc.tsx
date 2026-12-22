import {
  effect,
  event,
  formControl,
  host,
  onConnected,
  onDisconnected,
  state,
  type ComponentOptions,
} from "@naos-ui/core"
import { fillText, hostLocale } from "./internal/behavior/i18n.js"
import {
  bindFileUpload,
  fileUploadFileNames,
  fileUploadFormValue,
  formatFileSize,
} from "./internal/ui-sdk/file-upload.js"
import css from "./file-upload.wc.css?inline"

/** Text a file upload renders, for an app in another language (#307). */
export type NaosFileUploadI18n = {
  /** The dropzone message. Default `"Choose a file or drop it here"`. */
  dropzone: string
  /** The dropzone message with `multiple`. Default `"Choose files or drop them here"`. */
  dropzoneMultiple: string
  /** The trigger's text. Default `"Browse"`. */
  browse: string
  /** A file's remove button text. Default `"Remove"`. */
  remove: string
  /** A file's remove button accessible name; `{file}` is the file name. Default `"Remove {file}"`. */
  removeFile: string
  /** The clear button's text. Default `"Clear"`. */
  clear: string
}

export type NaosFileUploadProps = {
  accept?: string
  disabled?: boolean
  i18n?: Partial<NaosFileUploadI18n>
  label?: string
  maxFiles?: number
  multiple?: boolean
  name?: string
}

export const options = {
  reflect: ["disabled", "name"],
  styles: [css],
} satisfies ComponentOptions

export function NaosFileUpload({
  accept = "",
  disabled = false,
  i18n,
  label = "Upload files",
  maxFiles = 3,
  multiple = false,
  name = "",
}: NaosFileUploadProps = {}) {
  const files = state<File[]>([])
  const rejected = state<string[]>([])
  // File sizes follow the page's `lang` once connected (#307).
  const pageLocale = state<string | undefined>(undefined)
  const fileUploadService = state<ReturnType<typeof bindFileUpload> | null>(null)
  const changed = event<{ files: string[]; rejectedFiles: string[] }>("naos-change")
  const rejectedEvent = event<{ files: string[] }>("naos-invalid")
  const form = formControl({
    value: () => fileUploadFormValue({ files: files(), multiple, name }),
    reset: () => {
      files.set([])
      rejected.set([])
      fileUploadService()?.api.clear({ reason: "reset" })
    },
    disabled,
  })
  void form
  void name

  onConnected(() => {
    pageLocale.set(hostLocale(host().element))
    const input = host().root.querySelector("input")
    if (!input) return
    fileUploadService.set(
      bindFileUpload(input, {
        accept,
        disabled,
        maxFiles,
        multiple,
        defaultValue: files(),
        onValueChange(next, details) {
          const rejectedNames = details.rejected.map((item) => item.file.name)
          files.set(next)
          rejected.set(rejectedNames)
          if (details.reason !== "reset")
            changed.emit({ files: fileUploadFileNames(next), rejectedFiles: rejectedNames })
        },
        onReject(items) {
          const names = items.map((item) => item.file.name)
          rejected.set(names)
          rejectedEvent.emit({ files: names })
        },
      }),
    )
  })
  effect(() => {
    fileUploadService()?.configure({ accept, disabled, maxFiles, multiple })
  })
  onDisconnected(() => {
    fileUploadService()?.destroy()
    fileUploadService.set(null)
  })

  // The Browse button is the one keyboard stop. The dropzone only takes drops
  // and pointer clicks, so it isn't a nested button (#347).
  return (
    <section
      part="root"
      data-state={files().length === 0 ? "empty" : "filled"}
      data-disabled={disabled || undefined}
      data-value={fileUploadFileNames(files()).join(",")}
    >
      <label part="label">{label}</label>
      <div part="dropzone" role="group" aria-label={label}>
        <input
          part="input"
          type="file"
          hidden
          {...{ accept, multiple }}
          aria-label={label}
          name={undefined}
          disabled={disabled}
        />
        <span part="message">
          {multiple
            ? (i18n?.dropzoneMultiple ?? "Choose files or drop them here")
            : (i18n?.dropzone ?? "Choose a file or drop it here")}
        </span>
        <button part="trigger" type="button" disabled={disabled}>
          {i18n?.browse ?? "Browse"}
        </button>
      </div>
      <div part="items">
        {files().map((file, fileIndex) => (
          <div key={`${file.name}-${file.size}-${fileIndex}`} part="item">
            <span part="item-name">{file.name}</span>
            <span part="item-size">{formatFileSize(file.size, pageLocale())}</span>
            <button
              part="item-delete"
              type="button"
              disabled={disabled}
              aria-label={fillText(i18n?.removeFile ?? "Remove {file}", file.name)}
              onClick={() => fileUploadService()?.api.removeFile(file)}
            >
              {i18n?.remove ?? "Remove"}
            </button>
          </div>
        ))}
      </div>
      <div part="rejected" data-state={rejected().length === 0 ? "empty" : "filled"}>
        {rejected().join(",")}
      </div>
      <button
        part="clear"
        type="button"
        disabled={disabled}
        hidden={!files().length}
        onClick={() => fileUploadService()?.api.clear()}
      >
        {i18n?.clear ?? "Clear"}
      </button>
    </section>
  )
}

import { EditorContent, useEditor } from '@tiptap/react'
import { useEffect, useRef } from 'react'
import type { IlluminatedInitialsStyle, TipTapDoc } from '../../../shared/noteFile'
import { createEditorExtensions } from './extensions'
import { FormatToolbar } from './FormatToolbar'

/**
 * The rich-text editor inside one parchment note.
 *
 * The renderer owns the note's content while the window is open, exactly as it did in
 * Phase 3: a document is read once, when the note opens, and every later change is
 * reported upwards so the existing autosave queue can persist it. A state update from the
 * main process (a move, a resize) therefore never disturbs the caret.
 *
 * The whole-note default ink is applied as the editor's inherited text colour. A colour
 * the user applies to a selection is stored as a mark on that text and is rendered inline,
 * so it wins over the inherited colour without the two ever being written to the same
 * place.
 *
 * The illuminated initial is a *rendering* on top of the text (see
 * `./illuminatedInitials.ts`), driven by the note's settings rather than by the document,
 * so changing it never touches a character.
 */

interface NoteEditorProps {
  /** The document the note was opened with. */
  doc: TipTapDoc
  /** The note's whole-note default ink (`#rrggbb`). */
  inkColour: string
  /** The note's illuminated-initial settings. */
  initials: IlluminatedInitialsStyle
  /** True while the paper-appearance panel is open. */
  paperOpen: boolean
  /** Every document change, for the autosave queue. */
  onChange: (doc: TipTapDoc) => void
  /** A new whole-note default ink. */
  onInkChange: (ink: string) => void
  /** New illuminated-initial settings. */
  onInitialsChange: (initials: IlluminatedInitialsStyle) => void
  /** Open or close the paper-appearance panel. */
  onTogglePaper: () => void
}

export function NoteEditor({
  doc,
  inkColour,
  initials,
  paperOpen,
  onChange,
  onInkChange,
  onInitialsChange,
  onTogglePaper
}: NoteEditorProps) {
  // Read once. Re-feeding a document the renderer itself produced would throw the caret
  // away on every move and resize.
  const openingDoc = useRef(doc)

  // Kept in a ref so the editor can be created once and still call the newest handler.
  const notifyChange = useRef(onChange)
  useEffect(() => {
    notifyChange.current = onChange
  }, [onChange])

  // The decoration plugin reads the settings through this ref, so they can change without
  // the editor being rebuilt.
  const initialsRef = useRef(initials)
  initialsRef.current = initials

  const editor = useEditor({
    extensions: createEditorExtensions({ getInitials: () => initialsRef.current }),
    content: openingDoc.current,
    // Create the instance after the first paint rather than during render.
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: 'note-editor__content',
        spellcheck: 'false'
      }
    },
    onUpdate: ({ editor: instance }) => {
      notifyChange.current(instance.getJSON() as TipTapDoc)
    }
  })

  // Redraw the initial when the settings change. Compared by value, because the settings
  // object is rebuilt on every render of the note window (and a resize re-renders often).
  const applied = useRef('')
  useEffect(() => {
    if (!editor) return
    const wanted = JSON.stringify(initials)
    if (wanted === applied.current) return
    applied.current = wanted
    editor.commands.refreshIlluminatedInitials()
  }, [editor, initials])

  return (
    <div className="note-editor" style={{ color: inkColour }}>
      {editor ? (
        <FormatToolbar
          editor={editor}
          inkColour={inkColour}
          initials={initials}
          paperOpen={paperOpen}
          onInkChange={onInkChange}
          onInitialsChange={onInitialsChange}
          onTogglePaper={onTogglePaper}
        />
      ) : null}
      <EditorContent className="note-editor__scroll" editor={editor} />
    </div>
  )
}

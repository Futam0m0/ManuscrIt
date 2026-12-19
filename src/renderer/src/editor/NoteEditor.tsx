import { EditorContent, useEditor } from '@tiptap/react'
import { useEffect, useRef } from 'react'
import type { TipTapDoc } from '../../../shared/noteFile'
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
 */

interface NoteEditorProps {
  /** The document the note was opened with. */
  doc: TipTapDoc
  /** The note's whole-note default ink (`#rrggbb`). */
  inkColour: string
  /** Every document change, for the autosave queue. */
  onChange: (doc: TipTapDoc) => void
  /** A new whole-note default ink. */
  onInkChange: (ink: string) => void
}

export function NoteEditor({ doc, inkColour, onChange, onInkChange }: NoteEditorProps) {
  // Read once. Re-feeding a document the renderer itself produced would throw the caret
  // away on every move and resize.
  const openingDoc = useRef(doc)

  // Kept in a ref so the editor can be created once and still call the newest handler.
  const notifyChange = useRef(onChange)
  useEffect(() => {
    notifyChange.current = onChange
  }, [onChange])

  const editor = useEditor({
    extensions: createEditorExtensions(),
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

  return (
    <div className="note-editor" style={{ color: inkColour }}>
      {editor ? (
        <FormatToolbar editor={editor} inkColour={inkColour} onInkChange={onInkChange} />
      ) : null}
      <EditorContent className="note-editor__scroll" editor={editor} />
    </div>
  )
}

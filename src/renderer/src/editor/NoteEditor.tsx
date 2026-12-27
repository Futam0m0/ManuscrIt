import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import { useEffect, useRef } from 'react'
import type { IlluminatedInitialsStyle, TipTapDoc } from '../../../shared/noteFile'
import { initialArtworkUrl } from '../illuminatedInitialAssets'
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
 *
 * The bar above the text is the always-visible basic formatting toolbar. Everything else
 * lives in the quill dropdown, which the note window renders as a child of `.note` - not
 * of this editor's body - so the editor hands its instance up through `onEditorReady` for
 * the dropdown's selection-ink controls to drive.
 */

interface NoteEditorProps {
  /** The document the note was opened with. */
  doc: TipTapDoc
  /** The note's whole-note default ink (`#rrggbb`). */
  inkColour: string
  /** The note's illuminated-initial settings. */
  initials: IlluminatedInitialsStyle
  /** Every document change, for the autosave queue. */
  onChange: (doc: TipTapDoc) => void
  /** The editor instance, once created (and `null` when it is torn down). */
  onEditorReady: (editor: Editor | null) => void
}

export function NoteEditor({ doc, inkColour, initials, onChange, onEditorReady }: NoteEditorProps) {
  // Read once. Re-feeding a document the renderer itself produced would throw the caret
  // away on every move and resize.
  const openingDoc = useRef(doc)

  // Kept in a ref so the editor can be created once and still call the newest handler.
  const notifyChange = useRef(onChange)
  useEffect(() => {
    notifyChange.current = onChange
  }, [onChange])

  const notifyReady = useRef(onEditorReady)
  useEffect(() => {
    notifyReady.current = onEditorReady
  }, [onEditorReady])

  // The decoration plugin reads the settings through this ref, so they can change without
  // the editor being rebuilt.
  const initialsRef = useRef(initials)
  initialsRef.current = initials

  const editor = useEditor({
    extensions: createEditorExtensions({
      getInitials: () => initialsRef.current,
      // The renderer owns the artwork mapping; the plugin never imports the assets itself.
      getArtwork: initialArtworkUrl
    }),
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

  // Hand the instance to the note window, which needs it for the dropdown's selection-ink
  // controls; it is handed back as `null` when the editor is torn down.
  useEffect(() => {
    notifyReady.current(editor ?? null)
    return () => notifyReady.current(null)
  }, [editor])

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
      {editor ? <FormatToolbar editor={editor} /> : null}
      <EditorContent className="note-editor__scroll" editor={editor} />
    </div>
  )
}

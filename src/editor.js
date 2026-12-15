// The text editor (CodeMirror 6). Loaded on demand: it is by far the largest part of the app.
import { indentWithTab } from '@codemirror/commands';
import { HighlightStyle, LanguageDescription, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { basicSetup } from 'codemirror';

// Colours come from CSS variables, so the editor follows the light and dark themes by itself.
const theme = EditorView.theme({
  '&': { color: 'var(--text)', backgroundColor: 'var(--surface)', height: '100%', fontSize: '14px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.6', overflow: 'auto' },
  '.cm-content': { caretColor: 'var(--primary)', padding: '12px 0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--primary)' },
  '.cm-gutters': { backgroundColor: 'var(--surface)', color: 'var(--muted)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'var(--hover)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--hover)', color: 'var(--text)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'var(--selection)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--selection)' },
  '.cm-searchMatch': { backgroundColor: 'var(--mark)', outline: '1px solid var(--border-strong)' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--selection)', outline: '1px solid var(--border-strong)' },
  '.cm-panels': { backgroundColor: 'var(--surface-2)', color: 'var(--text)', borderColor: 'var(--border)' },
  '.cm-panels input, .cm-panels button': { font: 'inherit' },
  '.cm-textfield': { backgroundColor: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--border-strong)', borderRadius: '6px' },
  '.cm-button': { background: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--border-strong)', borderRadius: '6px' },
  '.cm-tooltip': { backgroundColor: 'var(--surface-2)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: '8px' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--primary)', color: 'var(--on-primary)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--surface-2)', border: 'none', color: 'var(--muted)' },
});

const highlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword], color: 'var(--hl-keyword)' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.character], color: 'var(--hl-string)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.unit], color: 'var(--hl-number)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment, tags.meta], color: 'var(--hl-comment)', fontStyle: 'italic' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.macroName], color: 'var(--hl-function)' },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.self], color: 'var(--hl-type)' },
  { tag: [tags.propertyName, tags.attributeName, tags.labelName], color: 'var(--hl-property)' },
  { tag: [tags.tagName, tags.angleBracket], color: 'var(--hl-tag)' },
  { tag: [tags.heading], color: 'var(--hl-keyword)', fontWeight: '700' },
  { tag: [tags.link, tags.url], color: 'var(--hl-string)', textDecoration: 'underline' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.inserted], color: 'var(--hl-string)' },
  { tag: [tags.deleted, tags.invalid], color: 'var(--danger)' },
  { tag: [tags.processingInstruction, tags.escape, tags.special(tags.variableName)], color: 'var(--hl-number)' },
]);

/** Name of the language used to highlight a file name, or '' for plain text. */
export const languageName = (filename) => LanguageDescription.matchFilename(languages, filename)?.name || '';

export function createEditor({ parent, doc, filename, readOnly = false, wrap = true, onChange, onSave }) {
  const language = new Compartment();
  const wrapping = new Compartment();
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        basicSetup,
        keymap.of([
          { key: 'Mod-s', preventDefault: true, run: () => { onSave?.(); return true; } },
          indentWithTab,
        ]),
        theme,
        syntaxHighlighting(highlight),
        language.of([]),
        wrapping.of(wrap ? EditorView.lineWrapping : []),
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        EditorView.contentAttributes.of({ 'aria-label': filename }),
        EditorView.updateListener.of((update) => update.docChanged && onChange?.()),
      ],
    }),
  });
  const description = LanguageDescription.matchFilename(languages, filename);
  description?.load().then((support) => view.dispatch({ effects: language.reconfigure(support) }), () => {});
  return {
    getText: () => view.state.doc.toString(),
    setWrap: (on) => view.dispatch({ effects: wrapping.reconfigure(on ? EditorView.lineWrapping : []) }),
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  };
}

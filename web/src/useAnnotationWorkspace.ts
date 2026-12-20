import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAnnotations } from './readerState';
import { useReadingExplanations } from './useReadingExplanations';
import type { ReaderIdentity } from './readerIdentity';

export interface AnnotationTarget {
  line: number;
  snippet: string;
  id?: string;
  draft?: string;
}

// One reading surface owns annotation state: inline strips, the compact editor
// sheet, the file list and the saved explanations all read from this hook.
export function useAnnotationWorkspace({
  identity,
  sourceHash,
  notify,
  code = false,
  active = true,
}: {
  identity: ReaderIdentity;
  sourceHash?: string;
  notify: (message: string) => void;
  code?: boolean;
  active?: boolean;
}) {
  const { annotations, persist, error, legacy, sync, resolveConflict } = useAnnotations(
    identity,
    notify,
    code,
  );
  const explanations = useReadingExplanations(identity, sourceHash, active);
  const [target, setTarget] = useState<AnnotationTarget | null>(null);
  const [expanded, setExpanded] = useState<string>();
  const [listOpen, setListOpen] = useState(false);
  const [legacyOpen, setLegacyOpen] = useState(false);
  const [stripsHidden, setStripsHidden] = useState(false);
  const dirty = useRef(false);

  const markDirty = useCallback((value: boolean) => {
    dirty.current = value;
  }, []);
  const canSwitch = useCallback(() => {
    if (!dirty.current) return true;
    notify('请先保存或关闭正在编辑的批注');
    return false;
  }, [notify]);

  const closeEditor = useCallback(() => {
    dirty.current = false;
    setTarget(null);
  }, []);
  const closeExpanded = useCallback(() => setExpanded(undefined), []);
  const openList = (legacy = false) => {
    if (!canSwitch()) return;
    closeEditor();
    if (legacy) setLegacyOpen(true);
    else setListOpen(true);
  };
  const openEditor = useCallback(
    (id: string) => {
      const item = annotations.find((value) => value.id === id);
      if (!item || !canSwitch()) return;
      setExpanded(undefined);
      setTarget({ line: item.line, snippet: item.snippet, id: item.id });
    },
    [annotations, canSwitch],
  );
  const openCreate = useCallback(
    (value: AnnotationTarget) => {
      if (!canSwitch()) return;
      setExpanded(undefined);
      setTarget(value);
    },
    [canSwitch],
  );
  const toggle = useCallback(
    (key: string) => {
      if (!canSwitch()) return;
      closeEditor();
      setExpanded((current) => (current === key ? undefined : key));
    },
    [canSwitch, closeEditor],
  );
  const toggleStrips = () => {
    setExpanded(undefined);
    setStripsHidden((hidden) => !hidden);
  };
  const openLine = useCallback(
    (line: number) => {
      const item = annotations.find(
        (value) => value.line === line && !value.pendingDelete && value.syncStatus !== 'deleting',
      );
      if (item) {
        toggle(`a:${item.id}`);
        return;
      }
      const explanation = explanations.find(
        (value) => !value.outdated && value.context.line === line,
      );
      if (explanation) toggle(`x:${explanation.id}`);
    },
    [annotations, explanations, toggle],
  );

  const referenceLines = useMemo(
    () =>
      [
        ...new Set([
          ...annotations
            .filter((value) => !value.pendingDelete && value.syncStatus !== 'deleting')
            .map((value) => value.line),
          ...explanations.filter((value) => !value.outdated).map((value) => value.context.line),
        ]),
      ].sort((a, b) => a - b),
    [annotations, explanations],
  );
  useEffect(() => {
    if (active) return;
    dirty.current = false;
    setTarget(null);
    setExpanded(undefined);
    setListOpen(false);
    setLegacyOpen(false);
  }, [active]);

  const editing = annotations.find((item) => item.id === target?.id);
  return {
    annotations,
    explanations,
    legacy,
    error,
    persist,
    sync,
    resolveConflict,
    referenceLines,
    target,
    editing,
    closeEditor,
    openCreate,
    openEditor,
    expanded,
    toggle,
    closeExpanded,
    listOpen,
    openList,
    setListOpen,
    legacyOpen,
    setLegacyOpen,
    stripsHidden,
    toggleStrips,
    openLine,
    markDirty,
    canSwitch,
    active,
  };
}
export type AnnotationWorkspace = ReturnType<typeof useAnnotationWorkspace>;

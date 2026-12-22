'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '@/i18n';
import { useLang } from '@/i18n/react';
import { endpoint, privateRequest } from '@/net/profile';
import { developPhoto, FILTERS, PHOTO_HEIGHT, PHOTO_LIMIT, PHOTO_WIDTH, type Photo, type PhotoFilter } from '@/photos';
import { AlbumBook, useBook } from './AlbumBook';
import bookStyles from './StickerAlbum.module.css';
import styles from './PhotoAlbum.module.css';

const PER_PAGE = 2;
const SPREADS = PHOTO_LIMIT / (PER_PAGE * 2);
const url = (photo: Photo) => endpoint('/api/photos?share=' + photo.id);
const preview = (photo: Photo) => url(photo) + '&thumb=1&v=' + photo.filter;
type Album = { photos?: Photo[]; pending?: Blob; failed?: boolean };

async function upload(blob: Blob, replace?: Photo) {
  const res = await privateRequest('/api/photos' + (replace ? '?replace=' + replace.id : ''), {
    method: 'POST', body: blob,
  });
  if (res.status === 409) return (await res.json()).photos as Photo[];
  if (!res.ok) throw new Error('Photo upload failed');
  return (await res.json()) as Photo;
}

export function usePhotography(toast: (message: string, duration: number) => void) {
  const [album, setAlbum] = useState<Album>();
  const busy = useRef(false);
  const takePhoto = useCallback(async (map: { takePhoto(): Promise<Blob> }) => {
    if (busy.current) return;
    busy.current = true;
    let pending: Blob | undefined;
    try {
      toast(t('photo.saving'), 15000);
      pending = await map.takePhoto();
      const saved = await upload(pending);
      if (Array.isArray(saved)) {
        toast('', 0);
        setAlbum({ photos: saved, pending });
      } else toast(t('photo.saved', { n: saved.slot, of: PHOTO_LIMIT }), 2400);
    } catch {
      if (pending) {
        toast('', 0);
        setAlbum({ failed: true, pending });
      } else toast(t('photo.error'), 3500);
    } finally { busy.current = false; }
  }, [toast]);
  const close = useCallback((saved?: Photo, replaced?: boolean) => {
    setAlbum(undefined);
    if (saved) toast(t(replaced ? 'photo.replaced' : 'photo.saved', { n: saved.slot, of: PHOTO_LIMIT }), 2400);
  }, [toast]);
  return { album, openAlbum: () => setAlbum({}), close, takePhoto };
}

export default function PhotoAlbum({ initial, close }: { initial: Album; close: (saved?: Photo, replaced?: boolean) => void }) {
  const lang = useLang();
  const [photos, setPhotos] = useState(initial.photos);
  const [selected, select] = useState<Photo>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [failed, setFailed] = useState(initial.failed);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [pendingUrl, setPendingUrl] = useState('');
  const pending = initial.pending;
  const dialog = useRef<HTMLDialogElement>(null);
  const latest = initial.photos?.reduce((last, photo) => photo.taken > last.taken ? photo : last, initial.photos[0]);
  const book = useBook(latest ? Math.ceil(latest.slot / (PER_PAGE * 2)) : 1, SPREADS, 1);
  const { go, flip, view } = book;
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    if (!pending) return;
    const link = URL.createObjectURL(pending);
    setPendingUrl(link);
    return () => URL.revokeObjectURL(link);
  }, [pending]);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const response = await privateRequest('/api/photos');
      if (!response.ok) throw new Error('Album unavailable');
      const list: Photo[] = await response.json();
      setPhotos(list);
    } catch { setFailed(true); }
  }, []);
  useEffect(() => { if (!pending && !initial.photos) void load(); }, [initial.photos, load, pending]);

  const back = useCallback(() => {
    if (busy) return;
    if (confirmDelete) { setConfirmDelete(false); setFailed(false); }
    else if (selected) { select(undefined); setFailed(false); }
    else close();
  }, [busy, close, confirmDelete, selected]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.stopImmediatePropagation();
      if (e.code === 'Escape') {
        e.preventDefault();
        if (!e.repeat) back();
      } else if (!selected && photos) {
        if (['ArrowRight', 'PageDown', 'KeyD'].includes(e.code)) go(1);
        if (['ArrowLeft', 'PageUp', 'KeyA'].includes(e.code)) go(-1);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [back, go, photos, selected]);

  const replace = async () => {
    if (!pending || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const result = await upload(pending, selected);
      if (Array.isArray(result)) {
        setStale(!!selected);
        select(undefined);
        setPhotos(result);
      } else close(result, !!selected);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  };

  const remove = async () => {
    if (!selected || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      let res = await privateRequest('/api/photos?id=' + selected.id, { method: 'DELETE' });
      if (res.status === 404) res = await privateRequest('/api/photos');
      if (!res.ok) throw new Error('Photo deletion failed');
      setPhotos(await res.json());
      setConfirmDelete(false);
      select(undefined);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  };

  const page = (n: number) => (
    <div className={`${bookStyles.page} ${n % 2 ? bookStyles.right : bookStyles.left} ${styles.page}`}>
      {[0, 1].map(offset => {
        const slot = n * PER_PAGE + offset + 1;
        const photo = photos?.find(p => p.slot === slot);
        const number = String(slot).padStart(2, '0');
        return photo ? (
          <button type="button" className={styles.print} key={photo.id} disabled={!!flip || busy} onClick={() => select(photo)}>
            <img src={preview(photo)} alt={t('photo.frame', { n: slot })} draggable={false} />
            <span className={styles.caption}>
              <b>№ {number}</b>
              <time>{new Date(photo.taken).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' })}</time>
              <span>{t(`photo.${photo.filter}`)}</span>
            </span>
          </button>
        ) : <div className={styles.empty} key={slot}><span>{number}</span></div>;
      })}
      <span className={bookStyles.folio}>{n + 1}</span>
    </div>
  );

  return (
    <dialog ref={dialog} aria-label={t('photo.title')} className={`${bookStyles.backdrop} ${styles.album}`}
      onCancel={e => { e.preventDefault(); back(); }} onClick={e => { if (e.target === e.currentTarget) back(); }}>
      {selected && !pending ? (
        <Editor photo={selected} back={back} busy={busy} setBusy={setBusy}
          confirmDelete={confirmDelete} deleteFailed={!!failed} onRequestDelete={() => setConfirmDelete(true)} onDelete={remove}
          onSave={filter => {
            setPhotos(list => list?.map(p => p.id === selected.id ? { ...p, filter } : p));
            select(undefined);
          }} />
      ) : pending && (selected || !photos) ? (
        <section className={styles.compare}>
          <h2>{selected ? t('photo.confirm', { n: selected.slot }) : t('photo.error')}</h2>
          <div className={styles.pair}>
            {selected && <figure><img src={url(selected)} alt="" /><figcaption>{t('photo.old')}</figcaption></figure>}
            <figure><img src={pendingUrl || undefined} alt="" /><figcaption>{t('photo.new')}</figcaption></figure>
          </div>
          {failed && selected && <p role="alert">{t('photo.error')}</p>}
          <div className={styles.actions}>
            <button type="button" disabled={busy} onClick={back}>{t(selected ? 'settings.back' : 'settings.restart.no')}</button>
            <button type="button" className={styles.primary} disabled={busy} onClick={replace}>
              {t(busy ? 'photo.saving' : selected ? 'photo.replace' : 'photo.retry')}
            </button>
          </div>
        </section>
      ) : photos ? (
        <section className={bookStyles.shell}>
          <div className={styles.header}>
            {pending && pendingUrl && <img src={pendingUrl} alt={t('photo.new')} />}
            <h2>{pending ? t(stale || photos.length < PHOTO_LIMIT ? 'photo.stale' : 'photo.full') : t('photo.title')}</h2>
            {!pending && <span>{t('photo.hint')}</span>}
          </div>
          <AlbumBook book={book} left={v => page((v - 1) * 2)} right={v => page(v * 2 - 1)} />
          <footer className={bookStyles.bar}>
            <button type="button" className={bookStyles.arrow} onClick={() => go(-1)} disabled={view === 1} aria-label={t('album.prev')}>‹</button>
            <span className={bookStyles.where}>{t('album.spread', { n: view, of: SPREADS })} · {photos.length} / {PHOTO_LIMIT}</span>
            <button type="button" className={bookStyles.arrow} onClick={() => go(1)} disabled={view === SPREADS} aria-label={t('album.next')}>›</button>
            {pending && photos.length < PHOTO_LIMIT && <button type="button" className={bookStyles.close} disabled={busy} onClick={replace}>{t(busy ? 'photo.saving' : 'photo.save')}</button>}
            <button type="button" className={bookStyles.close} onClick={back}>{t(pending ? 'settings.restart.no' : 'album.close')}</button>
          </footer>
          {pending && failed && <p role="alert">{t('photo.error')}</p>}
        </section>
      ) : (
        <div className={styles.actions}>
          <p role="status">{t(failed ? 'photo.unavailable' : 'photo.loading')}</p>
          {failed && <button type="button" onClick={load}>{t('photo.retry')}</button>}
          <button type="button" onClick={back}>{t('album.close')}</button>
        </div>
      )}
    </dialog>
  );
}

function Editor({ photo, back, onSave, busy, setBusy, confirmDelete, deleteFailed, onRequestDelete, onDelete }: {
  photo: Photo; back: () => void; onSave: (filter: PhotoFilter) => void; busy: boolean; setBusy: (busy: boolean) => void;
  confirmDelete: boolean; deleteFailed: boolean; onRequestDelete: () => void; onDelete: () => void;
}) {
  const [filter, setFilter] = useState(photo.filter);
  const [source, setSource] = useState<ImageData>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [share, setShare] = useState<'copied' | 'manual'>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const changed = filter !== photo.filter;
  useEffect(() => {
    let live = true;
    setError(false);
    void (async () => {
      const res = await privateRequest('/api/photos?original=' + photo.id);
      if (!res.ok) throw new Error('Original unavailable');
      const bitmap = await createImageBitmap(await res.blob());
      try {
        if (!live) return;
        const ctx = canvas.current!.getContext('2d')!;
        ctx.drawImage(bitmap, 0, 0);
        setSource(ctx.getImageData(0, 0, PHOTO_WIDTH, PHOTO_HEIGHT));
      } finally { bitmap.close(); }
    })().catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [photo.id, attempt]);

  useLayoutEffect(() => {
    if (!source) return;
    const frame = new ImageData(source.data.slice(), PHOTO_WIDTH, PHOTO_HEIGHT);
    developPhoto(frame.data, filter);
    canvas.current!.getContext('2d')!.putImageData(frame, 0, 0);
  }, [source, filter]);

  const save = async () => {
    setBusy(true);
    setError(false);
    try {
      const res = await privateRequest('/api/photos?id=' + photo.id + '&filter=' + filter, { method: 'PATCH' });
      if (!res.ok) throw new Error('Could not save');
      onSave(filter);
    } catch { setError(true); }
    finally { setBusy(false); }
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(url(photo)); setShare('copied'); }
    catch { setShare('manual'); }
  };

  return (
    <section className={styles.editor}>
      <div className={styles.header}><h2>{t('photo.frame', { n: photo.slot })}</h2><span>1920 × 1080</span></div>
      <canvas ref={canvas} width={PHOTO_WIDTH} height={PHOTO_HEIGHT} />
      {(!source || error) && <div className={styles.actions}>
        <span role="status">{t(error ? 'photo.unavailable' : 'photo.loading')}</span>
        {!source && error && <button type="button" onClick={() => setAttempt(n => n + 1)}>{t('photo.retry')}</button>}
      </div>}
      {confirmDelete ? <>
        <p role="status">{t('photo.deleteConfirm', { n: photo.slot })}</p>
        {deleteFailed && <p role="alert">{t('photo.deleteError')}</p>}
        <div className={styles.actions}>
          <button type="button" onClick={back} disabled={busy}>{t('settings.restart.no')}</button>
          <button type="button" className={styles.danger} disabled={busy} onClick={onDelete}>{t(busy ? 'photo.deleting' : 'photo.delete')}</button>
        </div>
      </> : <>
        <div className={styles.actions}>
          {FILTERS.map(f => <button key={f} type="button" disabled={!source || busy} aria-pressed={filter === f}
            onClick={() => { setFilter(f); setShare(undefined); }}>{t(`photo.${f}`)}</button>)}
        </div>
        <div className={styles.actions}>
          <button type="button" onClick={back} disabled={busy}>{t(changed ? 'settings.restart.no' : 'settings.back')}</button>
          <button type="button" disabled={busy || changed} onClick={copy} title={t('photo.shareHint')}>
            {t(share === 'copied' ? 'photo.copied' : 'photo.share')}
          </button>
          <button type="button" className={styles.danger} disabled={busy} onClick={onRequestDelete}>{t('photo.delete')}</button>
          <button type="button" className={styles.primary} disabled={busy || !changed} onClick={save}>{t(busy ? 'photo.saving' : 'photo.save')}</button>
        </div>
        {share === 'manual' && <input readOnly value={url(photo)} aria-label={t('photo.share')} autoFocus onFocus={e => e.currentTarget.select()} />}
      </>}
    </section>
  );
}

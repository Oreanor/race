'use client';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { t } from '@/i18n';
import { useLang } from '@/i18n/react';
import { flushProfile, loadRemote, profileLogin, profileState, retryProfile, signIn, signOut, watchProfile, type LoginError } from '@/net/profile';
import styles from './PlayerProfile.module.css';

export default function PlayerProfile({ driving }: { driving: boolean }) {
  useLang();
  const state = useSyncExternalStore(watchProfile, profileState, profileState);
  const login = profileLogin();
  const dialog = useRef<HTMLDialogElement>(null);
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LoginError>();
  const [confirm, setConfirm] = useState(false);
  const warning = state === 'offline' || state === 'expired' || state === 'conflict';
  const signForm = !login || state === 'expired';
  const open = () => {
    setError(undefined);
    setConfirm(false);
    setRegister(false);
    dialog.current?.showModal();
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!dialog.current?.open) return;
      e.stopImmediatePropagation();
      if (e.code === 'Escape' && busy) e.preventDefault();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [busy]);
  useEffect(() => {
    const save = () => queueMicrotask(() => { void flushProfile(); });
    const hidden = () => { if (document.hidden) save(); };
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', hidden);
    const interval = window.setInterval(save, 15000);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('pagehide', save);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);
  const run = async (action: () => Promise<boolean>) => {
    setError(undefined);
    setBusy(true);
    if (!await action()) setError('offline');
    setBusy(false);
  };
  if (driving) return warning ? <div role="status" className={styles.notice}>{t(`profile.${state}`)}</div> : null;
  return <>
    <button type="button" className={styles.badge} onClick={open}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
        <circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" />
      </svg>
      {login ?? t('profile.signIn')}
      {warning && <span>{t(`profile.${state}`)}</span>}
    </button>
    <dialog ref={dialog} className={styles.dialog} aria-label={t('profile.title')}
      onClose={() => dialog.current?.querySelector('form')?.reset()}>
      <div className="ui-dialog">
        <h2 className="ui-title">{signForm ? t(register ? 'profile.register' : 'profile.signIn') : login}</h2>
        {signForm ? (
          <form className="ui-form" onSubmit={async e => {
            e.preventDefault();
            if (busy) return;
            const form = new FormData(e.currentTarget);
            setBusy(true);
            const issue = await signIn(String(form.get('login')), String(form.get('password')), register);
            setError(issue || undefined);
            setBusy(false);
          }}>
            <p className="ui-text">{t(register ? 'profile.new' : 'profile.existing')}</p>
            <label>{t('profile.login')}<input className="ui-input" name="login" autoFocus autoComplete="username"
              required minLength={3} maxLength={32} defaultValue={login} /></label>
            <label>{t('profile.password')}<input className="ui-input" name="password" type="password" required
              minLength={8} maxLength={128} autoComplete={register ? 'new-password' : 'current-password'} /></label>
            <button type="submit" className="ui-btn" disabled={busy}>{t(register ? 'profile.create' : 'profile.signIn')}</button>
            {!login && <button className="ui-btn is-ghost" type="button" disabled={busy}
              onClick={() => { setError(undefined); setRegister(!register); }}>{t(register ? 'profile.signIn' : 'profile.register')}</button>}
          </form>
        ) : <>
          <p className="ui-text">{t(`profile.${state}`)}</p>
          {state === 'conflict' && <>
            <p className="ui-text">{t('profile.overwrite')}</p>
            <button type="button" className="ui-btn" disabled={busy} onClick={() => confirm ? void run(loadRemote) : setConfirm(true)}>
              {t(confirm ? 'profile.confirm' : 'profile.reload')}
            </button>
          </>}
          {state === 'offline' && <button type="button" className="ui-btn" disabled={busy}
            onClick={() => void run(retryProfile)}>{t('photo.retry')}</button>}
        </>}
        {error && <p className={styles.error} role="alert">{t(`profile.${error}`)}</p>}
        {login && state !== 'conflict' && <button type="button" className="ui-btn is-ghost" disabled={busy}
          onClick={() => void run(signOut)}>{t('profile.logout')}</button>}
        <button type="button" className="ui-btn is-ghost" disabled={busy} onClick={() => dialog.current?.close()}>{t('album.close')}</button>
      </div>
    </dialog>
  </>;
}

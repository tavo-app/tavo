import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LoginBadgeSlotContext } from './loginBadgeSlot.ts';
import { useT } from '../../i18n.ts';
import { loginStepOf, ompLoginChannel, ompLoginUrl, ompPromptKind, type OmpLoginState } from '../../../../shared/ompLogin';
import { explainOmpFailure } from '../../../../shared/ompSetup';
import { ProviderBrandIcon } from '../../ui/ProviderBrandIcon';
import { Dango } from '../../ui/mascot/Dango';
import { PopExit } from '../../ui/PopExit'
interface Props {
    /** 从厂商列表点进来的那个 logo 的屏幕矩形：徽标从它「浓缩」着落到标题栏右上角（2026-11-06） */
    enterFrom?: { x: number; y: number; w: number; h: number };
    onEntered?(): void;
    providerId?: string;
    state: OmpLoginState | null;
    provider: string;
    onStart(): void;
    onCancel(): Promise<unknown>;
    onSwitch(): Promise<void>;
    onContinue(): void;
}
/** Presentation only: native broker controls which actions exist. No provider-specific OAuth logic. */
export function OmpLoginPanel({ state, provider, providerId, enterFrom, onEntered, onStart, onCancel, onSwitch, onContinue }: Props) {
    const t = useT();
    const badgeSlot = useContext(LoginBadgeSlotContext);
    const badgeRef = useRef<HTMLButtonElement>(null);
    const [input, setInput] = useState('');
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [visible, setVisible] = useState(false);
    const [sending, setSending] = useState(false);
    /** 点了「开始登录」但 broker 还没回报 phase 的那一小段：先用猫头接住，别让点击没有反馈 */
    const [pending, setPending] = useState(false);
    /** 订阅授权里用户已经点了「打开授权页面」——从此只显示等待，不再给第二个行动点 */
    const [opened, setOpened] = useState(false);
    const locked = useRef(false);
    const epoch = useRef(0);
    useEffect(() => { epoch.current++; setInput(''); setVisible(false); setError(''); setNotice(''); setSending(false); setPending(false); setOpened(false); locked.current = false; }, [state?.phase, state?.prompt, state?.provider]);
    useEffect(() => () => { epoch.current++; }, []);
    const phase = state?.phase;
    const terminal = phase === 'done' || phase === 'failed' || phase === 'cancelled';
    const kind = ompPromptKind(state?.prompt);
    const url = ompLoginUrl(state?.launchUrl ?? state?.url ?? '');
    const open = async (): Promise<void> => {
        if (!url)
            return;
        const generation = epoch.current;
        try {
            await window.api.shell.openExternal(url);
            if (generation === epoch.current) setOpened(true);
        }
        catch {
            if (generation === epoch.current)
                setError(t('chat.ompLogin.openFail'));
        }
    };
    const copy = async (): Promise<void> => {
        if (!state?.url)
            return;
        const generation = epoch.current;
        try {
            await window.api.clipboard.writeText(state.url);
            if (generation === epoch.current)
                setNotice(t('chat.ompLogin.copied'));
        }
        catch {
            if (generation === epoch.current)
                setError(t('chat.ompLogin.copyFail'));
        }
    };
    const act = async (action: () => Promise<unknown>): Promise<void> => {
        const generation = epoch.current;
        try {
            const result = await action();
            if (result && typeof result === 'object' && 'ok' in result && !result.ok && generation === epoch.current) setError(t('chat.ompLogin.actionFail'));
        } catch { if (generation === epoch.current) setError(t('chat.ompLogin.actionFail')); }
    };
    const submit = async (): Promise<void> => {
        if (locked.current || !input.trim() || phase !== 'input')
            return;
        locked.current = true;
        setSending(true);
        setError('');
        const generation = epoch.current;
        try {
            const result = await window.api.omp.submitLogin(input);
            if (generation !== epoch.current)
                return;
            if (result.ok)
                setInput('');
            else
                setError(result.error ?? t('chat.ompLogin.submitFail'));
        }
        catch {
            if (generation === epoch.current)
                setError(t('chat.ompLogin.submitFail'));
        }
        finally {
            if (generation === epoch.current) {
                locked.current = false;
                setSending(false);
            }
        }
    };
    // 衔接动效（2026-11-06）：徽标一出现就摆在**点选那个 logo 的位置与大小**上，
    // 下一帧回到自己的位置 —— 视觉上就是「卡片浓缩成 logo 落到右上角」。
    // 时长/曲线走 --dur-med / --ease-out；减弱动态时这两个令牌被全局压到 0.01s，自动不播。
    useLayoutEffect(() => {
        const el = badgeRef.current;
        if (!el || !enterFrom) return;
        const to = el.getBoundingClientRect();
        if (!to.width || !to.height) return;
        const scale = Math.max(0.2, Math.min(enterFrom.w / to.width, enterFrom.h / to.height));
        const dx = enterFrom.x + enterFrom.w / 2 - (to.x + to.width / 2);
        const dy = enterFrom.y + enterFrom.h / 2 - (to.y + to.height / 2);
        el.style.transition = 'none';
        el.style.transform = `translate(${dx}px, ${dy}px) scale(${scale})`;
        el.style.transformOrigin = 'center';
        el.style.opacity = '0.35';
        const raf = requestAnimationFrame(() => {
            el.style.transition = 'transform var(--dur-med) var(--ease-out), opacity var(--dur-med) var(--ease-out)';
            el.style.transform = 'none';
            el.style.opacity = '1';
            onEntered?.();
        });
        return () => cancelAnimationFrame(raf);
    }, [enterFrom]);

    const failure = phase === 'failed' ? explainOmpFailure({ ctx: 'login', lines: state?.lines ?? [], error: state?.error }) : null;
    const waiting = phase === 'browser' || (phase === 'input' && kind === 'code' && !!url);
    const channel = ompLoginChannel({ url, prompt: state?.prompt, instructions: state?.instructions });
    const guide = t(channel === 'local' ? 'chat.ompLogin.guideLocal' : channel === 'subscription' ? 'chat.ompLogin.guideSubscription' : 'chat.ompLogin.guideApi');
    const autoOpened = useRef<string | null>(null);
    const autoUrl = url && !terminal ? url : '';
    useEffect(() => {
        if (!autoUrl || opened || autoOpened.current === autoUrl) return;
        autoOpened.current = autoUrl;
        void open();
    }, [autoUrl]);
    // 每一步只做一件事：用户点了「打开授权页面」之后这一屏就只剩等待（见 loginStepOf）
    const step = loginStepOf({ phase, hasUrl: !!url, opened: opened || sending });
    // 当前供应商徽标：挂在设置面板标题栏右上角，点它就是「更换」（不再占一条正文行）
    const badge = (
      <button ref={badgeRef} type="button" className="ui-btn ui-btn--icon ac-login-provider" data-action="switch-provider" data-provider={providerId ?? provider} title={`${provider} · ${t('chat.ompLogin.switch')}`} aria-label={`${provider} · ${t('chat.ompLogin.switch')}`} onClick={() => void act(onSwitch)}>
        <ProviderBrandIcon providerId={providerId ?? provider} size={16} />
      </button>
    );
    return <section className="ac-native-login">
  {badgeSlot ? createPortal(<PopExit>{badge}</PopExit>, badgeSlot) : null}
  <ol className="ac-native-steps" aria-label={t('chat.ompLogin.stepsAria')}>
    <li data-step="provider" data-state="done"><span className="ac-native-step-n" aria-hidden="true">✓</span>{t('chat.ompLogin.stepProvider')}</li>
    <li data-step="auth" aria-current={!terminal ? 'step' : undefined}><span className="ac-native-step-n" aria-hidden="true">2</span>{t('chat.ompLogin.stepAuth')}</li>
    <li data-step="confirm" aria-current={phase === 'done' ? 'step' : undefined}><span className="ac-native-step-n" aria-hidden="true">3</span>{t('chat.ompLogin.stepConfirm')}</li>
  </ol>
  <div className="ac-native-status" role="status">
   {step === 'start' && <><h4>{pending ? <><Dango state="wait" size={24} />{t('chat.ompLogin.connecting')}</> : t('chat.ompLogin.useExisting')}</h4><button type="button" className="ui-btn ui-btn--primary ui-btn--lg" disabled={pending} onClick={() => { setPending(true); onStart(); }}>{t('chat.ompLogin.startLogin')}</button></>}

   {/* 订阅授权：主行动只有一个「打开授权页面」，复制是次级 */}
   {step === 'browser' && <><h4>{t('chat.ompLogin.waitBrowser')}</h4><p className="ac-native-hint">{guide}</p><div className="ac-native-actions"><button type="button" className="ui-btn ui-btn--primary ui-btn--lg" onClick={() => void open()}>{t('chat.ompLogin.openAuth')}</button><button type="button" className="ui-btn ui-btn--ghost" onClick={() => void copy()}>{t('chat.ompLogin.copyLink')}</button></div></>}

   {/* 打开之后：只等网页把结果送回来，不再给按钮 */}
   {(step === 'waiting' || (step === 'done' && false)) && <><h4><Dango state="wait" size={24} />{t('chat.ompLogin.waitingReturn')}</h4><p>{t('chat.ompLogin.waitingReturnNote')}</p></>}

   {step === 'input' && <details className="ac-native-fallback" open><summary>{t('chat.ompLogin.summaryFill')}</summary><form onSubmit={e => { e.preventDefault(); void submit(); }}>
    <p className="ac-native-hint">{guide}</p>
    <label htmlFor="omp-native-answer" className={kind === 'secret' ? 'ac-native-sr' : undefined}>{kind === 'secret' ? t('chat.ompLogin.labelSecret') : kind === 'code' ? t('chat.ompLogin.labelCode') : t('chat.ompLogin.labelOther')}</label>
    <div className="ac-native-input-row"><input id="omp-native-answer" className="ui-input" type={kind === 'secret' && !visible ? 'password' : 'text'} value={input} onChange={e => setInput(e.target.value)} placeholder={kind === 'secret' ? t('chat.ompLogin.labelSecret') : t('chat.ompLogin.pastePh')} autoComplete="off" spellCheck={false} autoFocus disabled={sending}/>{kind === 'secret' && <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? t('chat.ompLogin.hide') : t('chat.ompLogin.show')}</button>}</div>
    {kind === 'code' && <p>{t('chat.ompLogin.codeNote')}</p>}
    <div className="ac-native-submit-row">
     {kind === 'secret' && <span className="ac-native-weak">{t('chat.ompLogin.pastePh')}</span>}
     {url && <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => void open()}>{t('chat.ompLogin.reopenAuth')}</button>}
     <button type="submit" className="ui-btn ui-btn--primary ui-btn--lg" disabled={sending || !input.trim()}>{sending ? t('chat.ompLogin.submitting') : t('chat.ompLogin.submitToOmp')}</button>
    </div>
   </form></details>}

   {step === 'done' && <><h4><Dango state="done" size={24} />{t('chat.ompLogin.statusDone')}</h4><p>{t('chat.ompLogin.savedNote')}</p><button type="button" className="ui-btn ui-btn--primary ui-btn--lg" onClick={onContinue}>{t('chat.ompLogin.pickModel')}</button></>}
   {step === 'failed' && <><h4><Dango state="err" size={24} />{failure?.title}</h4><p>{state?.lines.includes('EADDRINUSE') ? t('chat.ompLogin.portBusy') : state?.lines.includes('timeout') ? t('chat.ompLogin.timeout') : failure?.hint || t('chat.ompLogin.failDefault')}</p><button type="button" className="ui-btn ui-btn--primary ui-btn--lg" onClick={onStart}>{state?.lines.includes('GOOGLE_CLOUD_PROJECT_REQUIRED') ? t('chat.ompLogin.reloginConfigured') : t('chat.ompLogin.relogin')}</button></>}
   {step === 'cancelled' && <><h4>{t('chat.ompLogin.stopped')}</h4><p>{t('chat.ompLogin.stoppedNote')}</p><button type="button" className="ui-btn ui-btn--primary ui-btn--lg" onClick={onStart}>{t('chat.ompLogin.restart')}</button></>}
  </div>
  {error && <p className="ac-login-err" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  <footer className="ac-native-footer"><span>{t('chat.ompLogin.footer')}</span>{state && !terminal && <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => void act(onCancel)}>{t('chat.ompLogin.cancelLogin')}</button>}</footer>
 </section>;
}

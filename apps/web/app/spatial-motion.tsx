'use client';

import { useEffect } from 'react';

export function SpatialMotion() {
  useEffect(() => {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // 1. Fixed overlay host for click ripples (never mutates React-managed DOM)
    const host = document.createElement('div');
    host.className = 'ripple-layer';
    host.setAttribute('aria-hidden', 'true');
    document.body.appendChild(host);

    const onPointerDown = (event: PointerEvent) => {
      if (prefersReduced) return;
      const target = (event.target as HTMLElement | null)?.closest(
        'button, a, label.allergy-pill, summary, .glass-tile, .glass-tile-light, .preview-card, .order-card'
      ) as HTMLElement | null;
      if (!target) return;

      const ripple = document.createElement('span');
      const isSurface =
        target.classList.contains('glass-tile') ||
        target.classList.contains('glass-tile-light') ||
        target.classList.contains('preview-card') ||
        target.classList.contains('order-card');
      const size = isSurface ? 120 : 72;
      ripple.className = 'click-ripple' + (isSurface ? ' click-ripple-soft' : '');
      ripple.style.width = `${size}px`;
      ripple.style.height = `${size}px`;
      ripple.style.left = `${event.clientX - size / 2}px`;
      ripple.style.top = `${event.clientY - size / 2}px`;
      host.appendChild(ripple);
      ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
      window.setTimeout(() => ripple.remove(), 700);

      target.classList.remove('press-pop');
      // Force reflow so rapid repeated clicks re-trigger the spring pulse
      void target.offsetWidth;
      target.classList.add('press-pop');
      window.setTimeout(() => target.classList.remove('press-pop'), 380);
    };

    // 2. Scroll parallax + floating header condense + progress indicator
    let rafId = 0;
    const updateScroll = () => {
      rafId = 0;
      const y = window.scrollY || 0;
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const progress = Math.min(1, Math.max(0, y / max));
      document.documentElement.style.setProperty('--scroll-y', `${y}px`);
      document.documentElement.style.setProperty('--scroll-progress', progress.toFixed(4));
      document.documentElement.classList.toggle('is-scrolled', y > 24);
    };
    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(updateScroll);
    };
    updateScroll();

    // 3. Scroll-reveal observer for tiles, cards, and sections
    let observer: IntersectionObserver | null = null;
    if (!prefersReduced && 'IntersectionObserver' in window) {
      observer = new IntersectionObserver(
        entries => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              entry.target.classList.add('is-visible');
              observer?.unobserve(entry.target);
            }
          }
        },
        { threshold: 0.08, rootMargin: '0px 0px -24px 0px' }
      );
      const register = () => {
        document
          .querySelectorAll('.glass-tile, .glass-tile-light, .order-card, .hero-row, .pill-row')
          .forEach(el => {
            if (!el.classList.contains('reveal-ready')) {
              el.classList.add('reveal-ready');
              observer?.observe(el);
            }
          });
      };
      register();
      const mutation = new MutationObserver(register);
      mutation.observe(document.body, { childList: true, subtree: true });

      document.addEventListener('pointerdown', onPointerDown, { passive: true });
      window.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('resize', onScroll, { passive: true });

      return () => {
        document.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('scroll', onScroll);
        window.removeEventListener('resize', onScroll);
        if (rafId) window.cancelAnimationFrame(rafId);
        observer?.disconnect();
        mutation.disconnect();
        host.remove();
      };
    }

    document.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
      host.remove();
    };
  }, []);

  return <div className="scroll-progress-bar" aria-hidden="true" />;
}

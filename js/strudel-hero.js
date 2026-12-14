/* ===================================================================
 * Strudel hero player
 *
 * Adds a live-coded Strudel piece to the intro section.
 *  - Strudel itself (~570 KB) is loaded after the page has finished
 *    loading, so it never blocks first paint.
 *  - Nothing plays until the visitor presses the button (browsers
 *    block autoplay anyway).
 *  - The code in the textarea is editable; Ctrl/Cmd + Enter re-runs it.
 *
 * To change the piece, edit DEFAULT_CODE below.
 * To change the Strudel version, edit the data-strudel-src attribute
 * on #strudel-hero in index.html.
 * ------------------------------------------------------------------- */
(function () {
    'use strict';

    const root = document.getElementById('strudel-hero');
    if (!root) return;

    const btn      = root.querySelector('.strudel-hero__btn');
    const btnLabel = root.querySelector('.strudel-hero__btn-label');
    const codeEl   = root.querySelector('.strudel-hero__code');
    const hintEl   = root.querySelector('.strudel-hero__hint');
    const canvas   = root.querySelector('.strudel-hero__viz');
    const g        = canvas.getContext('2d');

    const STRUDEL_SRC = root.dataset.strudelSrc || 'https://unpkg.com/@strudel/web@1.3.0';
    const HINT_DEFAULT = 'live coded in Strudel · edit the code, then ctrl + enter to re-run';

    // Synth-only on purpose: no sample files to download, so it starts instantly.
    const DEFAULT_CODE = [
        'setcps(0.5)',
        'stack(',
        '  // bass',
        '  note("<c2 a1 f1 g1>").s("sawtooth")',
        '    .lpf(sine.range(250, 1400).slow(8)).gain(.6),',
        '  // pad',
        '  note("<[c4,e4,g4] [a3,c4,e4] [f3,a3,c4] [g3,b3,d4]>")',
        '    .s("triangle").attack(.2).release(.8).room(.7).gain(.35),',
        '  // pluck',
        '  note("c5 e5 g5 b5").fast(2).s("square")',
        '    .decay(.12).sustain(0).delay(.5).lpf(2500).gain(.15),',
        '  // kick + hats',
        '  note("c1*2").s("sine").decay(.18).sustain(0).gain(.9),',
        '  s("white*8").decay(.03).sustain(0).hpf(9000).gain(.18)',
        ')'
    ].join('\n');

    codeEl.value = DEFAULT_CODE;

    let repl = null;           // resolved Strudel repl
    let loadPromise = null;    // so we only ever load once
    const analysers = new WeakMap();   // AudioContext -> AnalyserNode
    const freq = new Uint8Array(128);  // fftSize 256 -> 128 bins
    let evalError = null;              // set by Strudel when code fails to run
    let playing = false;
    let raf = 0;


    /* loading
     * ---------------------------------------------------------------- */
    function injectScript(src) {
        return new Promise(function (resolve, reject) {
            const s = document.createElement('script');
            s.src = src;
            s.async = true;
            s.onload = resolve;
            s.onerror = function () { reject(new Error('Could not load Strudel')); };
            document.head.appendChild(s);
        });
    }

    // Strudel doesn't expose its output node, and it swaps in a fresh
    // AudioContext while starting up. So instead of grabbing a context early,
    // we listen for anything being connected to *any* speaker output and
    // feed a copy of it to an AnalyserNode that belongs to that context.
    function tapOutput() {
        const proto = AudioNode.prototype;
        const originalConnect = proto.connect;

        proto.connect = function (dest) {
            const result = originalConnect.apply(this, arguments);

            if (typeof AudioDestinationNode !== 'undefined' && dest instanceof AudioDestinationNode) {
                let an = analysers.get(dest.context);
                if (!an) {
                    an = dest.context.createAnalyser();
                    an.fftSize = 256;
                    an.smoothingTimeConstant = 0.82;
                    analysers.set(dest.context, an);
                }
                if (this !== an) {
                    try { originalConnect.call(this, an); } catch (e) { /* ignore */ }
                }
            }
            return result;
        };
    }

    function load() {
        if (loadPromise) return loadPromise;

        loadPromise = injectScript(STRUDEL_SRC).then(function () {
            if (typeof window.initStrudel !== 'function') {
                throw new Error('Strudel loaded but initStrudel is missing');
            }
            tapOutput();
            return window.initStrudel({
                onEvalError: function (err) { evalError = err; }
            });
        }).then(function (r) {
            repl = r;
            return r;
        }).catch(function (err) {
            loadPromise = null;     // allow a retry on the next click
            throw err;
        });

        return loadPromise;
    }

    // Start fetching once the page is idle so the first click is instant.
    function preloadWhenIdle() {
        const go = function () { load().catch(function () { /* retried on click */ }); };
        if ('requestIdleCallback' in window) {
            requestIdleCallback(go, { timeout: 4000 });
        } else {
            setTimeout(go, 2000);
        }
    }
    if (document.readyState === 'complete') {
        preloadWhenIdle();
    } else {
        window.addEventListener('load', preloadWhenIdle);
    }


    /* ui
     * ---------------------------------------------------------------- */
    function setHint(text, isError) {
        hintEl.textContent = text;
        hintEl.classList.toggle('is-error', !!isError);
    }

    function setPlaying(state) {
        playing = state;
        btn.setAttribute('aria-pressed', String(state));
        btnLabel.textContent = state ? 'stop' : 'press to play';
        root.classList.toggle('is-playing', state);
        if (state) { startViz(); } else { stopViz(); }
    }

    async function run() {
        btn.disabled = true;
        btnLabel.textContent = 'loading…';
        const wasPlaying = playing;
        try {
            const r = await load();
            evalError = null;
            await r.evaluate(codeEl.value);

            // Strudel reports bad code through onEvalError instead of throwing.
            if (evalError) {
                throw evalError;
            }
            setHint(HINT_DEFAULT, false);
            setPlaying(true);
        } catch (err) {
            // A failed re-run leaves the previous pattern playing.
            setHint(String(err && err.message ? err.message : err), true);
            setPlaying(wasPlaying);
        } finally {
            btn.disabled = false;
        }
    }

    function stop() {
        if (repl) repl.stop();
        setPlaying(false);
    }

    btn.addEventListener('click', function () {
        if (playing) { stop(); } else { run(); }
    });

    codeEl.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            run();
        }
    });


    /* visualizer
     * ---------------------------------------------------------------- */
    function resize() {
        const dpr = window.devicePixelRatio || 1;
        const w = root.clientWidth;
        const h = root.clientHeight;
        canvas.width  = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    window.addEventListener('resize', resize);
    resize();

    function draw() {
        const w = root.clientWidth;
        const h = root.clientHeight;
        g.clearRect(0, 0, w, h);

        const ctx = window.strudel && window.strudel.getAudioContext && window.strudel.getAudioContext();
        const analyser = ctx && analysers.get(ctx);

        if (analyser) {
            analyser.getByteFrequencyData(freq);

            const bars = 48;
            const usable = Math.floor(freq.length * 0.6);    // top bins are mostly empty
            const gap = 4;
            const barW = (w - gap * (bars - 1)) / bars;

            g.fillStyle = 'rgba(255, 255, 255, 0.55)';
            for (let i = 0; i < bars; i++) {
                // squash the scale so bass doesn't hog the left half of the screen
                const bin = Math.floor(Math.pow(i / bars, 1.7) * usable);
                const v = freq[bin] / 255;
                const barH = Math.max(2, v * h * 0.5);
                g.fillRect(i * (barW + gap), h - barH, barW, barH);
            }
        }
        raf = requestAnimationFrame(draw);
    }

    function startViz() {
        if (!raf) raf = requestAnimationFrame(draw);
    }

    function stopViz() {
        cancelAnimationFrame(raf);
        raf = 0;
        g.clearRect(0, 0, root.clientWidth, root.clientHeight);
    }

    // Don't burn battery drawing in a hidden tab.
    document.addEventListener('visibilitychange', function () {
        if (!playing) return;
        if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else { startViz(); }
    });

})();

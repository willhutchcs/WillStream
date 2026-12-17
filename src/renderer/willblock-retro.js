'use strict';

(() => {
  const WIDTH = 320;
  const HEIGHT = 240;

  class RetroSound {
    constructor() {
      this.muted = false;
      this.ctx = null;
    }

    setMuted(muted) {
      this.muted = Boolean(muted);
    }

    beep(freq = 440, durSec = 0.06, type = 'square', gainVal = 0.05) {
      if (this.muted || typeof AudioContext === 'undefined') return;
      try {
        if (!this.ctx) {
          const Ctx = window.AudioContext || window.webkitAudioContext;
          if (!Ctx) return;
          this.ctx = new Ctx();
        }
        if (this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
        gain.gain.setValueAtTime(gainVal, this.ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + durSec);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start();
        osc.stop(this.ctx.currentTime + durSec);
      } catch {
        // Ignore audio errors when context unavailable
      }
    }
  }

  function createHoopsGame(sound, onScore) {
    let timer = 45;
    let score = 0;
    let streak = 0;
    let hoopX = 246;
    let hoopY = 82;
    let hoopDir = 1;
    let aimAngle = -0.98;
    let power = 0.5;
    let powerDir = 1;
    let charging = false;
    let ball = null;
    let message = 'HOLD SPACE OR CLICK TO SHOOT';
    let messageTimer = 2.0;

    function reset() {
      timer = 45;
      score = 0;
      streak = 0;
      hoopX = 246;
      hoopY = 84;
      ball = null;
      charging = false;
      power = 0.5;
      message = 'SHOOT AROUND! HOLD SPACE TO AIM POWER';
      messageTimer = 2.0;
      onScore(0);
    }

    function launch() {
      if (ball || timer <= 0) return;
      const speed = 215 + power * 185;
      ball = {
        x: 48,
        y: 184,
        vx: Math.cos(aimAngle) * speed,
        vy: Math.sin(aimAngle) * speed,
        scored: false,
      };
      charging = false;
      sound.beep(520, 0.05, 'triangle', 0.06);
    }

    return {
      id: 'hoops',
      title: "Hoops '89",
      hint: 'Up/Down Aim • Hold Space (or Click) Shoot',
      reset,
      onKeyDown(key) {
        if (timer <= 0 && (key === ' ' || key === 'Enter')) {
          reset();
          return;
        }
        if (key === 'ArrowUp' || key === 'w' || key === 'W') {
          aimAngle = Math.max(-1.28, aimAngle - 0.05);
        } else if (key === 'ArrowDown' || key === 's' || key === 'S') {
          aimAngle = Math.min(-0.62, aimAngle + 0.05);
        } else if (key === ' ') {
          if (!ball && timer > 0) charging = true;
        }
      },
      onKeyUp(key) {
        if (key === ' ' && charging) launch();
      },
      onPointerDown() {
        if (timer <= 0) {
          reset();
        } else if (!ball) {
          charging = true;
        }
      },
      onPointerUp() {
        if (charging) launch();
      },
      update(dt) {
        if (messageTimer > 0) messageTimer = Math.max(0, messageTimer - dt);
        if (timer > 0) {
          timer = Math.max(0, timer - dt);
        }
        if (streak >= 2) {
          hoopY += hoopDir * (22 + streak * 4) * dt;
          if (hoopY < 58) {
            hoopY = 58;
            hoopDir = 1;
          } else if (hoopY > 120) {
            hoopY = 120;
            hoopDir = -1;
          }
        }
        if (charging) {
          power += powerDir * 1.35 * dt;
          if (power >= 1) {
            power = 1;
            powerDir = -1;
          } else if (power <= 0.15) {
            power = 0.15;
            powerDir = 1;
          }
        }
        if (ball) {
          ball.x += ball.vx * dt;
          ball.y += ball.vy * dt;
          ball.vy += 380 * dt;

          // Backboard bounce
          const boardX = hoopX + 19;
          if (ball.x + 6 >= boardX && ball.x - 6 <= boardX + 4 && ball.y >= hoopY - 26 && ball.y <= hoopY + 4 && ball.vx > 0) {
            ball.vx *= -0.55;
            ball.x = boardX - 6;
            sound.beep(240, 0.04, 'square', 0.04);
          }

          // Rim score check while falling through hoop
          if (!ball.scored && ball.vy > 0 && Math.abs(ball.x - hoopX) < 13 && Math.abs(ball.y - hoopY) < 7) {
            ball.scored = true;
            streak += 1;
            const pts = streak >= 3 ? 3 : 2;
            score += pts;
            onScore(score);
            message = streak >= 3 ? `ON FIRE! +${pts} (${streak} STREAK)` : `SWISH! +${pts}`;
            messageTimer = 1.1;
            sound.beep(784, 0.07, 'square', 0.06);
            setTimeout(() => sound.beep(1046, 0.09, 'square', 0.05), 65);
          }

          if (ball.y > HEIGHT + 16 || ball.x > WIDTH + 16 || ball.x < -16) {
            if (!ball.scored) {
              streak = 0;
              message = 'BRICK!';
              messageTimer = 0.7;
              sound.beep(170, 0.08, 'sawtooth', 0.04);
            }
            ball = null;
          }
        }
      },
      draw(ctx) {
        // Court background
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
        ctx.fillStyle = '#7c2d12';
        ctx.fillRect(0, 198, WIDTH, 42);
        ctx.strokeStyle = '#fb923c';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, 198);
        ctx.lineTo(WIDTH, 198);
        ctx.stroke();

        // Shot clock & streak
        ctx.fillStyle = '#fde047';
        ctx.font = 'bold 11px monospace';
        ctx.fillText(`TIME ${Math.ceil(timer)}s`, 12, 18);
        ctx.fillStyle = '#86efac';
        ctx.fillText(`STREAK ${streak}`, 120, 18);

        // Pole & Backboard
        ctx.fillStyle = '#475569';
        ctx.fillRect(hoopX + 21, hoopY - 26, 4, 224 - (hoopY - 26));
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(hoopX + 18, hoopY - 26, 5, 30);
        ctx.strokeStyle = '#ef4444';
        ctx.strokeRect(hoopX + 17, hoopY - 12, 5, 11);

        // Net & Rim
        ctx.strokeStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.moveTo(hoopX - 13, hoopY);
        ctx.lineTo(hoopX - 8, hoopY + 15);
        ctx.lineTo(hoopX + 8, hoopY + 15);
        ctx.lineTo(hoopX + 13, hoopY);
        ctx.stroke();
        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(hoopX - 14, hoopY);
        ctx.lineTo(hoopX + 18, hoopY);
        ctx.stroke();

        // Shooter sprite
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(36, 174, 10, 14);
        ctx.fillStyle = '#fef3c7';
        ctx.fillRect(38, 165, 7, 8);
        ctx.fillStyle = '#1d4ed8';
        ctx.fillRect(36, 188, 4, 10);
        ctx.fillRect(42, 188, 4, 10);

        // Aim dots
        if (!ball && timer > 0) {
          ctx.fillStyle = 'rgba(253, 224, 71, 0.7)';
          for (let i = 1; i <= 5; i++) {
            const d = i * 9;
            ctx.fillRect(48 + Math.cos(aimAngle) * d, 184 + Math.sin(aimAngle) * d, 2, 2);
          }
        }

        // Ball
        const bx = ball ? ball.x : 48;
        const by = ball ? ball.y : 182;
        ctx.fillStyle = '#ea580c';
        ctx.beginPath();
        ctx.arc(bx, by, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#431407';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Power bar
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(14, 210, 120, 12);
        ctx.fillStyle = power > 0.75 ? '#ef4444' : power > 0.4 ? '#22c55e' : '#38bdf8';
        ctx.fillRect(16, 212, Math.round(116 * power), 8);
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 9px monospace';
        ctx.fillText('PWR', 140, 219);

        if (messageTimer > 0) {
          ctx.fillStyle = '#fde047';
          ctx.font = 'bold 11px monospace';
          ctx.fillText(message, 12, 40);
        }
        if (timer <= 0) {
          ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
          ctx.fillRect(54, 86, 212, 56);
          ctx.fillStyle = '#fde047';
          ctx.font = 'bold 13px monospace';
          ctx.fillText(`FINAL SCORE: ${score}`, 86, 109);
          ctx.fillStyle = '#93c5fd';
          ctx.font = '10px monospace';
          ctx.fillText('PRESS SPACE OR CLICK TO REPLAY', 66, 128);
        }
      },
    };
  }

  function createBlocksGame(sound, onScore) {
    const COLS = 10;
    const ROWS = 18;
    const CELL = 12;
    const OFF_X = 98;
    const OFF_Y = 12;
    const COLORS = ['', '#22d3ee', '#facc15', '#c084fc', '#4ade80', '#f87171', '#60a5fa', '#fb923c'];
    const SHAPES = [
      null,
      [[1, 1, 1, 1]],
      [[2, 2], [2, 2]],
      [[0, 3, 0], [3, 3, 3]],
      [[0, 4, 4], [4, 4, 0]],
      [[5, 5, 0], [0, 5, 5]],
      [[6, 0, 0], [6, 6, 6]],
      [[0, 0, 7], [7, 7, 7]],
    ];

    let board = [];
    let current = null;
    let nextId = 1;
    let score = 0;
    let lines = 0;
    let dropAcc = 0;
    let gameOver = false;

    function spawn() {
      const id = nextId;
      nextId = 1 + Math.floor(Math.random() * 7);
      const shape = SHAPES[id].map((r) => r.slice());
      current = {
        x: Math.floor((COLS - shape[0].length) / 2),
        y: 0,
        shape,
      };
      if (collides(current.x, current.y, current.shape)) {
        gameOver = true;
        sound.beep(150, 0.2, 'sawtooth', 0.06);
      }
    }

    function reset() {
      board = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
      score = 0;
      lines = 0;
      dropAcc = 0;
      gameOver = false;
      nextId = 1 + Math.floor(Math.random() * 7);
      spawn();
      onScore(0);
    }

    function collides(px, py, shape) {
      for (let r = 0; r < shape.length; r++) {
        for (let c = 0; c < shape[r].length; c++) {
          if (!shape[r][c]) continue;
          const x = px + c;
          const y = py + r;
          if (x < 0 || x >= COLS || y >= ROWS) return true;
          if (y >= 0 && board[y][x]) return true;
        }
      }
      return false;
    }

    function lock() {
      for (let r = 0; r < current.shape.length; r++) {
        for (let c = 0; c < current.shape[r].length; c++) {
          if (current.shape[r][c]) {
            const y = current.y + r;
            if (y >= 0) board[y][current.x + c] = current.shape[r][c];
          }
        }
      }
      let cleared = 0;
      for (let r = ROWS - 1; r >= 0; r--) {
        if (board[r].every((v) => v !== 0)) {
          board.splice(r, 1);
          board.unshift(Array(COLS).fill(0));
          cleared += 1;
          r += 1;
        }
      }
      if (cleared > 0) {
        lines += cleared;
        score += [0, 100, 300, 500, 800][cleared] || 800;
        onScore(score);
        sound.beep(660 + cleared * 110, 0.09, 'square', 0.05);
      } else {
        sound.beep(260, 0.03, 'triangle', 0.04);
      }
      spawn();
    }

    function rotate() {
      const m = current.shape;
      const rotated = m[0].map((_, idx) => m.map((row) => row[idx]).reverse());
      for (const offset of [0, -1, 1, -2, 2]) {
        if (!collides(current.x + offset, current.y, rotated)) {
          current.x += offset;
          current.shape = rotated;
          sound.beep(480, 0.03, 'triangle', 0.04);
          return;
        }
      }
    }

    function stepDown() {
      if (!collides(current.x, current.y + 1, current.shape)) {
        current.y += 1;
      } else {
        lock();
      }
    }

    return {
      id: 'blocks',
      title: 'Block Drop',
      hint: 'Arrows Move/Rotate • Space Drop',
      reset,
      onKeyDown(key) {
        if (gameOver) {
          if (key === ' ' || key === 'Enter') reset();
          return;
        }
        if (key === 'ArrowLeft' || key === 'a' || key === 'A') {
          if (!collides(current.x - 1, current.y, current.shape)) current.x -= 1;
        } else if (key === 'ArrowRight' || key === 'd' || key === 'D') {
          if (!collides(current.x + 1, current.y, current.shape)) current.x += 1;
        } else if (key === 'ArrowDown' || key === 's' || key === 'S') {
          stepDown();
          dropAcc = 0;
        } else if (key === 'ArrowUp' || key === 'w' || key === 'W') {
          rotate();
        } else if (key === ' ') {
          while (!collides(current.x, current.y + 1, current.shape)) {
            current.y += 1;
          }
          lock();
          dropAcc = 0;
        }
      },
      onKeyUp() {},
      onPointerDown() {
        if (gameOver) reset();
        else rotate();
      },
      onPointerUp() {},
      update(dt) {
        if (gameOver) return;
        const speed = Math.max(0.14, 0.65 - Math.floor(lines / 8) * 0.07);
        dropAcc += dt;
        if (dropAcc >= speed) {
          dropAcc = 0;
          stepDown();
        }
      },
      draw(ctx) {
        ctx.fillStyle = '#090d16';
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
        ctx.fillStyle = '#111827';
        ctx.fillRect(OFF_X, OFF_Y, COLS * CELL, ROWS * CELL);
        ctx.strokeStyle = '#334155';
        ctx.strokeRect(OFF_X - 1, OFF_Y - 1, COLS * CELL + 2, ROWS * CELL + 2);

        const drawCell = (cx, cy, colorIdx) => {
          ctx.fillStyle = COLORS[colorIdx] || '#94a3b8';
          ctx.fillRect(cx + 1, cy + 1, CELL - 2, CELL - 2);
        };

        for (let r = 0; r < ROWS; r++) {
          for (let c = 0; c < COLS; c++) {
            if (board[r][c]) drawCell(OFF_X + c * CELL, OFF_Y + r * CELL, board[r][c]);
          }
        }
        if (current && !gameOver) {
          for (let r = 0; r < current.shape.length; r++) {
            for (let c = 0; c < current.shape[r].length; c++) {
              if (current.shape[r][c]) {
                drawCell(OFF_X + (current.x + c) * CELL, OFF_Y + (current.y + r) * CELL, current.shape[r][c]);
              }
            }
          }
        }

        // Next piece & lines HUD
        ctx.fillStyle = '#94a3b8';
        ctx.font = 'bold 10px monospace';
        ctx.fillText('NEXT', 236, 26);
        const ns = SHAPES[nextId];
        for (let r = 0; r < ns.length; r++) {
          for (let c = 0; c < ns[r].length; c++) {
            if (ns[r][c]) {
              ctx.fillStyle = COLORS[ns[r][c]];
              ctx.fillRect(236 + c * 10, 34 + r * 10, 9, 9);
            }
          }
        }
        ctx.fillStyle = '#e2e8f0';
        ctx.fillText(`LINES ${lines}`, 236, 92);

        if (gameOver) {
          ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
          ctx.fillRect(66, 96, 188, 48);
          ctx.fillStyle = '#f87171';
          ctx.font = 'bold 13px monospace';
          ctx.fillText('GAME OVER', 120, 117);
          ctx.fillStyle = '#93c5fd';
          ctx.font = '10px monospace';
          ctx.fillText('SPACE OR CLICK TO RESTART', 82, 134);
        }
      },
    };
  }

  function createBreakerGame(sound, onScore) {
    let paddleX = 132;
    const paddleW = 56;
    let ball = { x: 160, y: 196, vx: 110, vy: -145 };
    let bricks = [];
    let score = 0;
    let lives = 3;
    let leftHeld = false;
    let rightHeld = false;
    let gameOver = false;

    const ROW_COLORS = ['#ef4444', '#fbbf24', '#22c55e', '#38bdf8'];

    function buildBricks() {
      bricks = [];
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 9; c++) {
          bricks.push({ x: 14 + c * 33, y: 28 + r * 14, w: 29, h: 10, alive: true, color: ROW_COLORS[r] });
        }
      }
    }

    function reset() {
      score = 0;
      lives = 3;
      gameOver = false;
      paddleX = 132;
      ball = { x: 160, y: 196, vx: 115, vy: -145 };
      buildBricks();
      onScore(0);
    }

    return {
      id: 'breaker',
      title: 'Brick Breaker',
      hint: 'Left/Right Move Paddle',
      reset,
      onKeyDown(key) {
        if (gameOver && (key === ' ' || key === 'Enter')) {
          reset();
          return;
        }
        if (key === 'ArrowLeft' || key === 'a' || key === 'A') leftHeld = true;
        if (key === 'ArrowRight' || key === 'd' || key === 'D') rightHeld = true;
      },
      onKeyUp(key) {
        if (key === 'ArrowLeft' || key === 'a' || key === 'A') leftHeld = false;
        if (key === 'ArrowRight' || key === 'd' || key === 'D') rightHeld = false;
      },
      onPointerDown(x) {
        if (gameOver) {
          reset();
        } else {
          paddleX = Math.max(4, Math.min(WIDTH - paddleW - 4, x - paddleW / 2));
        }
      },
      onPointerUp() {},
      update(dt) {
        if (gameOver) return;
        if (leftHeld) paddleX -= 220 * dt;
        if (rightHeld) paddleX += 220 * dt;
        paddleX = Math.max(4, Math.min(WIDTH - paddleW - 4, paddleX));

        ball.x += ball.vx * dt;
        ball.y += ball.vy * dt;

        if (ball.x < 5) {
          ball.x = 5;
          ball.vx = Math.abs(ball.vx);
          sound.beep(320, 0.03, 'square', 0.03);
        } else if (ball.x > WIDTH - 5) {
          ball.x = WIDTH - 5;
          ball.vx = -Math.abs(ball.vx);
          sound.beep(320, 0.03, 'square', 0.03);
        }
        if (ball.y < 14) {
          ball.y = 14;
          ball.vy = Math.abs(ball.vy);
          sound.beep(320, 0.03, 'square', 0.03);
        }

        // Paddle collision
        if (ball.vy > 0 && ball.y >= 214 && ball.y <= 223 && ball.x >= paddleX - 3 && ball.x <= paddleX + paddleW + 3) {
          const offset = (ball.x - (paddleX + paddleW / 2)) / (paddleW / 2);
          ball.vx = offset * 175;
          ball.vy = -Math.abs(ball.vy);
          ball.y = 214;
          sound.beep(480, 0.04, 'triangle', 0.05);
        }

        // Brick collisions
        for (const b of bricks) {
          if (!b.alive) continue;
          if (ball.x + 4 >= b.x && ball.x - 4 <= b.x + b.w && ball.y + 4 >= b.y && ball.y - 4 <= b.y + b.h) {
            b.alive = false;
            ball.vy *= -1;
            score += 25;
            onScore(score);
            sound.beep(680, 0.05, 'square', 0.05);
            break;
          }
        }

        if (bricks.every((b) => !b.alive)) {
          buildBricks();
          ball.vy *= 1.08;
          sound.beep(980, 0.12, 'square', 0.06);
        }

        if (ball.y > HEIGHT + 8) {
          lives -= 1;
          sound.beep(180, 0.14, 'sawtooth', 0.05);
          if (lives <= 0) {
            gameOver = true;
          } else {
            ball = { x: paddleX + paddleW / 2, y: 196, vx: 115, vy: -145 };
          }
        }
      },
      draw(ctx) {
        ctx.fillStyle = '#090d16';
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
        ctx.fillStyle = '#94a3b8';
        ctx.font = 'bold 10px monospace';
        ctx.fillText(`LIVES ${lives}`, 12, 16);

        for (const b of bricks) {
          if (!b.alive) continue;
          ctx.fillStyle = b.color;
          ctx.fillRect(b.x, b.y, b.w, b.h);
        }

        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(paddleX, 218, paddleW, 7);
        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.arc(ball.x, ball.y, 4.5, 0, Math.PI * 2);
        ctx.fill();

        if (gameOver) {
          ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
          ctx.fillRect(66, 96, 188, 48);
          ctx.fillStyle = '#f87171';
          ctx.font = 'bold 13px monospace';
          ctx.fillText('GAME OVER', 120, 117);
          ctx.fillStyle = '#93c5fd';
          ctx.font = '10px monospace';
          ctx.fillText('SPACE OR CLICK TO RESTART', 82, 134);
        }
      },
    };
  }

  function createShooterGame(sound, onScore) {
    let shipX = 152;
    let bullets = [];
    let enemyBullets = [];
    let enemies = [];
    let enemyDir = 1;
    let enemyShootTimer = 0;
    let wave = 1;
    let score = 0;
    let lives = 3;
    let leftHeld = false;
    let rightHeld = false;
    let cooldown = 0;
    let gameOver = false;

    function spawnWave() {
      enemies = [];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 8; c++) {
          enemies.push({ x: 34 + c * 32, y: 28 + r * 22, alive: true, row: r });
        }
      }
    }

    function reset() {
      shipX = 152;
      bullets = [];
      enemyBullets = [];
      wave = 1;
      score = 0;
      lives = 3;
      gameOver = false;
      spawnWave();
      onScore(0);
    }

    function shoot() {
      if (cooldown > 0 || gameOver) return;
      bullets.push({ x: shipX + 7, y: 210 });
      cooldown = 0.22;
      sound.beep(880, 0.04, 'square', 0.04);
    }

    return {
      id: 'invaders',
      title: 'Star Blaster',
      hint: 'Left/Right Move • Space Fire',
      reset,
      onKeyDown(key) {
        if (gameOver && (key === ' ' || key === 'Enter')) {
          reset();
          return;
        }
        if (key === 'ArrowLeft' || key === 'a' || key === 'A') leftHeld = true;
        if (key === 'ArrowRight' || key === 'd' || key === 'D') rightHeld = true;
        if (key === ' ') shoot();
      },
      onKeyUp(key) {
        if (key === 'ArrowLeft' || key === 'a' || key === 'A') leftHeld = false;
        if (key === 'ArrowRight' || key === 'd' || key === 'D') rightHeld = false;
      },
      onPointerDown() {
        if (gameOver) reset();
        else shoot();
      },
      onPointerUp() {},
      update(dt) {
        if (gameOver) return;
        cooldown = Math.max(0, cooldown - dt);
        if (leftHeld) shipX -= 170 * dt;
        if (rightHeld) shipX += 170 * dt;
        shipX = Math.max(8, Math.min(WIDTH - 24, shipX));

        for (const b of bullets) b.y -= 280 * dt;
        bullets = bullets.filter((b) => b.y > -6);

        for (const eb of enemyBullets) eb.y += 145 * dt;
        enemyBullets = enemyBullets.filter((eb) => eb.y < HEIGHT + 6);

        const alive = enemies.filter((e) => e.alive);
        if (alive.length === 0) {
          wave += 1;
          spawnWave();
          sound.beep(1040, 0.14, 'square', 0.05);
          return;
        }

        let hitEdge = false;
        const stepX = enemyDir * (26 + wave * 6) * dt;
        for (const e of alive) {
          e.x += stepX;
          if (e.x < 10 || e.x > WIDTH - 24) hitEdge = true;
        }
        if (hitEdge) {
          enemyDir *= -1;
          for (const e of alive) {
            e.y += 8;
            if (e.y >= 198) gameOver = true;
          }
        }

        enemyShootTimer += dt;
        if (enemyShootTimer >= Math.max(0.45, 1.2 - wave * 0.1)) {
          enemyShootTimer = 0;
          const shooter = alive[Math.floor(Math.random() * alive.length)];
          if (shooter) enemyBullets.push({ x: shooter.x + 7, y: shooter.y + 10 });
        }

        for (const b of bullets) {
          for (const e of alive) {
            if (e.alive && b.x >= e.x && b.x <= e.x + 14 && b.y >= e.y && b.y <= e.y + 10) {
              e.alive = false;
              b.y = -99;
              score += (3 - e.row) * 20;
              onScore(score);
              sound.beep(420, 0.05, 'sawtooth', 0.04);
              break;
            }
          }
        }

        for (const eb of enemyBullets) {
          if (eb.x >= shipX && eb.x <= shipX + 16 && eb.y >= 214 && eb.y <= 226) {
            eb.y = HEIGHT + 99;
            lives -= 1;
            sound.beep(160, 0.16, 'sawtooth', 0.06);
            if (lives <= 0) gameOver = true;
          }
        }
      },
      draw(ctx) {
        ctx.fillStyle = '#050811';
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
        ctx.fillStyle = '#94a3b8';
        ctx.font = 'bold 10px monospace';
        ctx.fillText(`WAVE ${wave}  LIVES ${lives}`, 12, 16);

        const colors = ['#f87171', '#facc15', '#4ade80'];
        for (const e of enemies) {
          if (!e.alive) continue;
          ctx.fillStyle = colors[e.row] || '#38bdf8';
          ctx.fillRect(e.x + 2, e.y, 10, 6);
          ctx.fillRect(e.x, e.y + 4, 14, 4);
        }

        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(shipX, 218, 16, 6);
        ctx.fillRect(shipX + 6, 212, 4, 6);

        ctx.fillStyle = '#fde047';
        for (const b of bullets) ctx.fillRect(b.x, b.y, 2, 6);

        ctx.fillStyle = '#fb7185';
        for (const eb of enemyBullets) ctx.fillRect(eb.x, eb.y, 3, 6);

        if (gameOver) {
          ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
          ctx.fillRect(66, 96, 188, 48);
          ctx.fillStyle = '#f87171';
          ctx.font = 'bold 13px monospace';
          ctx.fillText('GAME OVER', 120, 117);
          ctx.fillStyle = '#93c5fd';
          ctx.font = '10px monospace';
          ctx.fillText('SPACE OR CLICK TO RESTART', 82, 134);
        }
      },
    };
  }

  function createSnakeGame(sound, onScore) {
    const CELL = 12;
    const COLS = Math.floor(WIDTH / CELL);
    const ROWS = Math.floor(HEIGHT / CELL);
    let snake = [];
    let dir = { x: 1, y: 0 };
    let nextDir = { x: 1, y: 0 };
    let food = { x: 14, y: 10 };
    let stepAcc = 0;
    let score = 0;
    let gameOver = false;

    function placeFood() {
      for (let i = 0; i < 40; i++) {
        const fx = Math.floor(Math.random() * COLS);
        const fy = Math.floor(Math.random() * ROWS);
        if (!snake.some((s) => s.x === fx && s.y === fy)) {
          food = { x: fx, y: fy };
          return;
        }
      }
    }

    function reset() {
      snake = [{ x: 8, y: 10 }, { x: 7, y: 10 }, { x: 6, y: 10 }];
      dir = { x: 1, y: 0 };
      nextDir = { x: 1, y: 0 };
      score = 0;
      stepAcc = 0;
      gameOver = false;
      placeFood();
      onScore(0);
    }

    return {
      id: 'snake',
      title: 'Snake DX',
      hint: 'Arrows / WASD Steer Snake',
      reset,
      onKeyDown(key) {
        if (gameOver && (key === ' ' || key === 'Enter')) {
          reset();
          return;
        }
        if ((key === 'ArrowUp' || key === 'w' || key === 'W') && dir.y === 0) nextDir = { x: 0, y: -1 };
        else if ((key === 'ArrowDown' || key === 's' || key === 'S') && dir.y === 0) nextDir = { x: 0, y: 1 };
        else if ((key === 'ArrowLeft' || key === 'a' || key === 'A') && dir.x === 0) nextDir = { x: -1, y: 0 };
        else if ((key === 'ArrowRight' || key === 'd' || key === 'D') && dir.x === 0) nextDir = { x: 1, y: 0 };
      },
      onKeyUp() {},
      onPointerDown() {
        if (gameOver) reset();
      },
      onPointerUp() {},
      update(dt) {
        if (gameOver) return;
        stepAcc += dt;
        const interval = Math.max(0.065, 0.13 - Math.floor(score / 100) * 0.01);
        if (stepAcc < interval) return;
        stepAcc = 0;
        dir = nextDir;

        const head = {
          x: (snake[0].x + dir.x + COLS) % COLS,
          y: (snake[0].y + dir.y + ROWS) % ROWS,
        };
        if (snake.some((s) => s.x === head.x && s.y === head.y)) {
          gameOver = true;
          sound.beep(150, 0.18, 'sawtooth', 0.06);
          return;
        }
        snake.unshift(head);
        if (head.x === food.x && head.y === food.y) {
          score += 20;
          onScore(score);
          placeFood();
          sound.beep(740, 0.06, 'square', 0.05);
        } else {
          snake.pop();
        }
      },
      draw(ctx) {
        ctx.fillStyle = '#07130d';
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(food.x * CELL + 2, food.y * CELL + 2, CELL - 4, CELL - 4);
        snake.forEach((seg, idx) => {
          ctx.fillStyle = idx === 0 ? '#4ade80' : '#16a34a';
          ctx.fillRect(seg.x * CELL + 1, seg.y * CELL + 1, CELL - 2, CELL - 2);
        });
        if (gameOver) {
          ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
          ctx.fillRect(66, 96, 188, 48);
          ctx.fillStyle = '#f87171';
          ctx.font = 'bold 13px monospace';
          ctx.fillText('GAME OVER', 120, 117);
          ctx.fillStyle = '#93c5fd';
          ctx.font = '10px monospace';
          ctx.fillText('SPACE OR CLICK TO RESTART', 82, 134);
        }
      },
    };
  }

  class WillblockRetroConsole {
    constructor(canvas, ui) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.canvas.width = WIDTH;
      this.canvas.height = HEIGHT;
      this.ui = ui || {};
      this.sound = new RetroSound();
      this.running = false;
      this.rafId = null;
      this.lastTs = 0;

      this.activeIdx = 0;
      this.scores = new Map();
      const onScore = (val, gameId) => this._updateScore(val, gameId);
      this.games = [
        createHoopsGame(this.sound, (val) => onScore(val, 'hoops')),
        createBlocksGame(this.sound, (val) => onScore(val, 'blocks')),
        createBreakerGame(this.sound, (val) => onScore(val, 'breaker')),
        createShooterGame(this.sound, (val) => onScore(val, 'invaders')),
        createSnakeGame(this.sound, (val) => onScore(val, 'snake')),
      ];
      for (const g of this.games) {
        g.reset();
      }
      this._bindEvents();
      this._renderChrome();
      this.activeGame.draw(this.ctx);
    }

    get activeGame() {
      return this.games[this.activeIdx] || this.games[0];
    }

    setMuted(muted) {
      this.sound.setMuted(muted);
    }

    switchGame(idOrIdx) {
      const idx =
        typeof idOrIdx === 'number'
          ? idOrIdx
          : this.games.findIndex((g) => g.id === idOrIdx);
      if (idx < 0 || idx >= this.games.length) return;
      this.activeIdx = idx;
      this._renderChrome();
      this.activeGame.draw(this.ctx);
    }

    _readBest(id) {
      try {
        return Number.parseInt(localStorage.getItem(`willblock-retro-best-${id}`) || '0', 10) || 0;
      } catch {
        return 0;
      }
    }

    _writeBest(id, val) {
      try {
        localStorage.setItem(`willblock-retro-best-${id}`, String(val));
      } catch {
        // Ignore restricted storage contexts
      }
    }

    _updateScore(val, gameId) {
      const id = gameId || this.activeGame?.id;
      if (!id) return;
      this.scores.set(id, val);
      const prevBest = this._readBest(id);
      if (val > prevBest) {
        this._writeBest(id, val);
      }
      if (this.activeGame && id === this.activeGame.id) {
        this._renderChrome();
      }
    }

    _renderChrome() {
      const active = this.activeGame;
      if (!active) return;
      const id = active.id;
      const sc = this.scores.get(id) || 0;
      const best = this._readBest(id);
      if (this.ui.scoreEl) this.ui.scoreEl.textContent = `SCORE ${sc} • BEST ${best}`;
      if (this.ui.hintEl) this.ui.hintEl.textContent = `${active.hint} • 1-5 Switch`;
      if (this.ui.buttons) {
        this.ui.buttons.forEach((btn, idx) => {
          btn.classList.toggle('is-active', idx === this.activeIdx);
        });
      }
    }

    _bindEvents() {
      this._onKeyDown = (e) => {
        if (!this.running) return;
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
          e.preventDefault();
        }
        if (/^[1-5]$/.test(e.key)) {
          this.switchGame(Number(e.key) - 1);
          return;
        }
        this.activeGame.onKeyDown(e.key);
      };
      this._onKeyUp = (e) => {
        if (!this.running) return;
        this.activeGame.onKeyUp(e.key);
      };
      this._onPointerDown = (e) => {
        if (!this.running) return;
        const rect = this.canvas.getBoundingClientRect();
        const cx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * WIDTH;
        this.activeGame.onPointerDown(cx);
      };
      this._onPointerUp = () => {
        if (!this.running) return;
        this.activeGame.onPointerUp();
      };

      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('keyup', this._onKeyUp);
      this.canvas.addEventListener('pointerdown', this._onPointerDown);
      window.addEventListener('pointerup', this._onPointerUp);
    }

    resume() {
      if (this.running) return;
      this.running = true;
      this.lastTs = performance.now();
      const tick = (now) => {
        if (!this.running) return;
        const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTs) / 1000));
        this.lastTs = now;
        this.activeGame.update(dt);
        this.activeGame.draw(this.ctx);
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    pause() {
      this.running = false;
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }
  }

  window.WillblockRetroConsole = WillblockRetroConsole;
})();

// Ferrari Virtual Showroom & Configurator Interactive Logic

const CAR_DATABASE = {
  sf90: {
    name: 'Ferrari SF90 Stradale',
    subtitle: 'Extreme sports car performance reimagined with PHEV hybrid architecture.',
    badge: 'SF90 Stradale',
    hp: '1000 CV',
    accel: '2.5 s',
    speed: '> 340 km/h',
    engine: '4.0L V8 Turbo + 3 e-Motors',
    basePrice: 528765,
    bodyType: 'supercar'
  },
  '296gtb': {
    name: 'Ferrari 296 GTB',
    subtitle: 'Defining fun to drive: 120° V6 turbo hybrid delivering unmatched acoustic agility.',
    badge: '296 GTB',
    hp: '830 CV',
    accel: '2.9 s',
    speed: '> 330 km/h',
    engine: '3.0L 120° V6 Turbo PHEV',
    basePrice: 342205,
    bodyType: 'berlinetta'
  },
  daytona: {
    name: 'Ferrari Daytona SP3',
    subtitle: 'Icona Series limited edition honoring the legendary 1967 24 Hours of Daytona.',
    badge: 'Daytona SP3 (Icona)',
    hp: '840 CV',
    accel: '2.85 s',
    speed: '> 340 km/h',
    engine: '6.5L Naturally Aspirated V12',
    basePrice: 2250000,
    bodyType: 'icona'
  },
  purosangue: {
    name: 'Ferrari Purosangue',
    subtitle: 'First ever four-door, four-seater V12 Thoroughbred from Maranello.',
    badge: 'Purosangue',
    hp: '725 CV',
    accel: '3.3 s',
    speed: '310 km/h',
    engine: '6.5L Mid-Front V12',
    basePrice: 402000,
    bodyType: 'suv'
  }
};

let currentModelKey = 'sf90';
let currentColorHex = '#D40000';
let currentAngle = 'side';
let headlightsOn = false;
let animationFrameId = null;

// Initialize Showroom on DOM load
document.addEventListener('DOMContentLoaded', () => {
  console.log('🏎️ Ferrari Atelier Showroom initialized in Microsoft Windows environment.');
  initCanvas();
  setupEventListeners();
  updateUI();
});

// Canvas Car Renderer (High performance 2D procedural rendering with specular lighting)
function initCanvas() {
  const canvas = document.getElementById('carCanvas');
  const ctx = canvas.getContext('2d');
  let t = 0;

  function render() {
    t += 0.02;
    const width = canvas.width;
    const height = canvas.height;
    ctx.clearRect(0, 0, width, height);

    // Floor reflections & showroom shadow
    const floorY = 400;
    const gradFloor = ctx.createRadialGradient(width / 2, floorY, 50, width / 2, floorY, 380);
    gradFloor.addColorStop(0, 'rgba(0, 0, 0, 0.7)');
    gradFloor.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = gradFloor;
    ctx.beginPath();
    ctx.ellipse(width / 2, floorY + 10, 360, 40, 0, 0, Math.PI * 2);
    ctx.fill();

    // Car Body Rendering based on angle and active color
    drawCarBody(ctx, width, height, floorY, t);

    animationFrameId = requestAnimationFrame(render);
  }

  render();
}

function drawCarBody(ctx, width, height, floorY, t) {
  const cx = width / 2;
  const cy = floorY - 60;

  ctx.save();

  // Subtle floating suspension breath
  const hover = Math.sin(t) * 1.5;

  if (currentAngle === 'side') {
    drawSideView(ctx, cx, cy + hover);
  } else if (currentAngle === 'front') {
    drawFrontView(ctx, cx, cy + hover);
  } else {
    drawRearView(ctx, cx, cy + hover);
  }

  ctx.restore();
}

function drawSideView(ctx, cx, cy) {
  // Main chassis aerodynamic curve
  ctx.beginPath();
  ctx.moveTo(cx - 300, cy + 30); // Rear bumper
  ctx.bezierCurveTo(cx - 280, cy - 20, cx - 220, cy - 40, cx - 140, cy - 50); // Rear deck / spoiler
  ctx.bezierCurveTo(cx - 80, cy - 85, cx + 20, cy - 85, cx + 80, cy - 50); // Roofline / cockpit
  ctx.bezierCurveTo(cx + 170, cy - 40, cx + 260, cy + 10, cx + 310, cy + 30); // Low aggressive hood & nose
  ctx.lineTo(cx + 310, cy + 42);
  ctx.bezierCurveTo(cx + 260, cy + 42, cx + 240, cy + 15, cx + 200, cy + 15); // Front wheel arch
  ctx.lineTo(cx - 150, cy + 38);
  ctx.bezierCurveTo(cx - 190, cy + 15, cx - 230, cy + 15, cx - 260, cy + 38); // Rear wheel arch
  ctx.closePath();

  // Paint gradient fill
  const paintGrad = ctx.createLinearGradient(cx - 250, cy - 80, cx + 250, cy + 40);
  paintGrad.addColorStop(0, adjustBrightness(currentColorHex, -30));
  paintGrad.addColorStop(0.3, currentColorHex);
  paintGrad.addColorStop(0.6, adjustBrightness(currentColorHex, 40)); // Specular highlight
  paintGrad.addColorStop(1, adjustBrightness(currentColorHex, -20));
  ctx.fillStyle = paintGrad;
  ctx.fill();

  // Highlight stroke
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Cockpit Tinted Glass
  ctx.beginPath();
  ctx.moveTo(cx - 110, cy - 48);
  ctx.bezierCurveTo(cx - 70, cy - 78, cx + 20, cy - 78, cx + 70, cy - 48);
  ctx.lineTo(cx - 110, cy - 48);
  ctx.closePath();
  ctx.fillStyle = 'rgba(10, 15, 25, 0.9)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.stroke();

  // Wheels (Forged diamond alloys)
  drawWheel(ctx, cx - 210, cy + 38, 38);
  drawWheel(ctx, cx + 215, cy + 38, 38);

  // Scuderia Ferrari Shield on Front Wing
  ctx.fillStyle = '#FFCC00';
  ctx.beginPath();
  ctx.arc(cx + 140, cy - 10, 6, 0, Math.PI * 2);
  ctx.fill();

  // Headlights beam if toggled
  if (headlightsOn) {
    ctx.fillStyle = 'rgba(200, 240, 255, 0.25)';
    ctx.beginPath();
    ctx.moveTo(cx + 310, cy + 30);
    ctx.lineTo(cx + 460, cy + 10);
    ctx.lineTo(cx + 460, cy + 70);
    ctx.closePath();
    ctx.fill();
  }
}

function drawFrontView(ctx, cx, cy) {
  // Frontal aggressive stance
  ctx.beginPath();
  ctx.moveTo(cx - 180, cy + 35);
  ctx.bezierCurveTo(cx - 160, cy - 20, cx - 90, cy - 70, cx, cy - 70);
  ctx.bezierCurveTo(cx + 90, cy - 70, cx + 160, cy - 20, cx + 180, cy + 35);
  ctx.lineTo(cx - 180, cy + 35);
  ctx.closePath();

  const grad = ctx.createRadialGradient(cx, cy - 10, 20, cx, cy, 180);
  grad.addColorStop(0, adjustBrightness(currentColorHex, 30));
  grad.addColorStop(1, adjustBrightness(currentColorHex, -30));
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
  ctx.stroke();

  // Front Splitter & Air Intakes
  ctx.fillStyle = '#111';
  ctx.fillRect(cx - 120, cy + 18, 240, 16);

  // Headlights
  const lightColor = headlightsOn ? '#93c5fd' : '#334155';
  ctx.fillStyle = lightColor;
  ctx.shadowColor = headlightsOn ? '#60a5fa' : 'transparent';
  ctx.shadowBlur = headlightsOn ? 18 : 0;
  ctx.fillRect(cx - 150, cy, 35, 8);
  ctx.fillRect(cx + 115, cy, 35, 8);
  ctx.shadowBlur = 0;

  // Front Prancing Horse Emblem
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('🐎', cx - 7, cy + 28);
}

function drawRearView(ctx, cx, cy) {
  // Rear diffuser & aerodynamic wings
  ctx.beginPath();
  ctx.moveTo(cx - 190, cy + 35);
  ctx.bezierCurveTo(cx - 170, cy - 30, cx - 100, cy - 65, cx, cy - 65);
  ctx.bezierCurveTo(cx + 100, cy - 65, cx + 170, cy - 30, cx + 190, cy + 35);
  ctx.lineTo(cx - 190, cy + 35);
  ctx.closePath();

  ctx.fillStyle = currentColorHex;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.stroke();

  // Quad LED Taillights
  ctx.fillStyle = '#ef4444';
  ctx.shadowColor = '#dc2626';
  ctx.shadowBlur = 12;
  ctx.fillRect(cx - 140, cy - 10, 30, 8);
  ctx.fillRect(cx - 95, cy - 10, 30, 8);
  ctx.fillRect(cx + 65, cy - 10, 30, 8);
  ctx.fillRect(cx + 110, cy - 10, 30, 8);
  ctx.shadowBlur = 0;

  // Central Twin Exhaust Pipes
  ctx.fillStyle = '#64748b';
  ctx.beginPath();
  ctx.arc(cx - 18, cy + 16, 10, 0, Math.PI * 2);
  ctx.arc(cx + 18, cy + 16, 10, 0, Math.PI * 2);
  ctx.fill();
}

function drawWheel(ctx, x, y, radius) {
  // Tire
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#1e2024';
  ctx.fill();
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 4;
  ctx.stroke();

  // Carbon Ceramic Rotor & Yellow Brembo Caliper
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.75, 0, Math.PI * 2);
  ctx.fillStyle = '#475569';
  ctx.fill();

  ctx.fillStyle = '#FFCC00';
  ctx.fillRect(x - 6, y - radius * 0.7, 12, 14);

  // Star-spoke Alloy Rim
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.5, 0, Math.PI * 2);
  ctx.fillStyle = '#94a3b8';
  ctx.fill();

  ctx.fillStyle = '#FFCC00';
  ctx.beginPath();
  ctx.arc(x, y, 4, 0, Math.PI * 2);
  ctx.fill();
}

function adjustBrightness(hex, percent) {
  const num = parseInt(hex.replace('#', ''), 16);
  const r = Math.min(255, Math.max(0, (num >> 16) + percent));
  const g = Math.min(255, Math.max(0, ((num >> 8) & 0x00FF) + percent));
  const b = Math.min(255, Math.max(0, (num & 0x0000FF) + percent));
  return `rgb(${r}, ${g}, ${b})`;
}

// Event Listeners & Interaction Handlers
function setupEventListeners() {
  // Model Selector Buttons
  document.querySelectorAll('.model-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.model-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentModelKey = btn.dataset.model;
      console.log(`[Showroom] Switched car model to: ${CAR_DATABASE[currentModelKey].name}`);
      updateUI();
    });
  });

  // Color Swatches
  document.querySelectorAll('.color-swatch').forEach(swatch => {
    swatch.addEventListener('click', () => {
      document.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('active'));
      swatch.classList.add('active');
      currentColorHex = swatch.dataset.color;
      const colorName = swatch.dataset.name;
      document.getElementById('currentColorLabel').innerHTML = `Active Paint: <strong>${colorName}</strong>`;
      console.log(`[Showroom] Applied paint color: ${colorName} (${currentColorHex})`);
    });
  });

  // View Angle Controls
  document.getElementById('viewAngleSide').addEventListener('click', (e) => setAngle('side', e.target));
  document.getElementById('viewAngleFront').addEventListener('click', (e) => setAngle('front', e.target));
  document.getElementById('viewAngleRear').addEventListener('click', (e) => setAngle('rear', e.target));

  function setAngle(angle, btn) {
    currentAngle = angle;
    document.querySelectorAll('.ctrl-btn').forEach(b => {
      if (b.id.startsWith('viewAngle')) b.classList.remove('active');
    });
    btn.classList.add('active');
    console.log(`[Showroom] Changed viewing angle to: ${angle}`);
  }

  // Toggle Lights
  document.getElementById('toggleLightsBtn').addEventListener('click', () => {
    headlightsOn = !headlightsOn;
    console.log(`[Showroom] Headlights toggled: ${headlightsOn ? 'ON' : 'OFF'}`);
  });

  // Engine Rev
  document.getElementById('engineRevBtn').addEventListener('click', () => {
    console.log(`[Showroom] 🔊 Engine Rev triggered for ${CAR_DATABASE[currentModelKey].name}! 9,000 RPM recorded.`);
    alert(`🔊 V8 Twin-Turbo ignited! 1000 CV roaring at 9,000 RPM.`);
  });

  // Performance Checkboxes -> Recalculate price
  ['chkFiorano', 'chkExhaust', 'chkCarbon', 'chkTelemetry'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('change', () => {
        calculatePrice();
        console.log(`[Showroom] Option ${id} toggled: ${el.checked}`);
      });
    }
  });

  // Search input
  document.getElementById('searchBtn').addEventListener('click', handleSearch);
  document.getElementById('modelSearchInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleSearch();
  });

  // Reservation Form Submit
  document.getElementById('submitReservationBtn').addEventListener('click', handleSubmitReservation);

  // Reset Button
  document.getElementById('resetConfigBtn').addEventListener('click', () => {
    ['chkFiorano', 'chkExhaust', 'chkCarbon', 'chkTelemetry'].forEach(id => {
      document.getElementById(id).checked = false;
    });
    document.getElementById('clientName').value = '';
    document.getElementById('clientEmail').value = '';
    document.getElementById('vanityPlate').value = '';
    calculatePrice();
    document.getElementById('orderStatusCard').classList.add('hidden');
    console.log('[Showroom] Options reset to default.');
  });
}

function handleSearch() {
  const query = document.getElementById('modelSearchInput').value.trim().toLowerCase();
  if (!query) return;

  const foundKey = Object.keys(CAR_DATABASE).find(k => {
    const car = CAR_DATABASE[k];
    return car.name.toLowerCase().includes(query) || car.badge.toLowerCase().includes(query) || car.engine.toLowerCase().includes(query);
  });

  if (foundKey) {
    document.querySelectorAll('.model-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.model === foundKey);
    });
    currentModelKey = foundKey;
    updateUI();
    console.log(`[Showroom] Search found matching model: ${CAR_DATABASE[foundKey].name}`);
  } else {
    alert(`No Ferrari model found matching "${query}". Try "SF90", "296", "Daytona", or "V12".`);
  }
}

function updateUI() {
  const car = CAR_DATABASE[currentModelKey];
  document.getElementById('activeCarTitle').textContent = car.name;
  document.getElementById('activeCarSubtitle').textContent = car.subtitle;
  document.getElementById('selectedModelBadge').textContent = car.badge;

  document.getElementById('valHp').textContent = car.hp;
  document.getElementById('valAccel').textContent = car.accel;
  document.getElementById('valSpeed').textContent = car.speed;
  document.getElementById('valEngine').textContent = car.engine;
  document.getElementById('valBasePrice').textContent = `$${car.basePrice.toLocaleString()}`;

  calculatePrice();
}

function calculatePrice() {
  const car = CAR_DATABASE[currentModelKey];
  let optionsTotal = 0;

  ['chkFiorano', 'chkExhaust', 'chkCarbon', 'chkTelemetry'].forEach(id => {
    const el = document.getElementById(id);
    if (el && el.checked) {
      optionsTotal += Number(el.value);
    }
  });

  const grandTotal = car.basePrice + optionsTotal;

  document.getElementById('summaryBasePrice').textContent = `$${car.basePrice.toLocaleString()}`;
  document.getElementById('summaryOptionsPrice').textContent = `$${optionsTotal.toLocaleString()}`;
  document.getElementById('summaryTotalPrice').textContent = `$${grandTotal.toLocaleString()}`;

  return { base: car.basePrice, options: optionsTotal, total: grandTotal };
}

function handleSubmitReservation() {
  const name = document.getElementById('clientName').value.trim();
  const email = document.getElementById('clientEmail').value.trim();
  const country = document.getElementById('clientCountry').value;
  const plate = document.getElementById('vanityPlate').value.trim() || 'NONE';

  if (!name || !email) {
    alert('Please enter your Client Name and Email Address to confirm reservation.');
    return;
  }

  const { total } = calculatePrice();
  const car = CAR_DATABASE[currentModelKey];
  const orderRef = `FERRARI-${Date.now().toString().slice(-6)}`;

  const card = document.getElementById('orderStatusCard');
  card.classList.remove('hidden');

  document.getElementById('statusDetails').innerHTML = `
    Order Ref: <strong>${orderRef}</strong><br>
    Model: <strong>${car.name}</strong><br>
    Client: <strong>${name}</strong> (${email})<br>
    Destination: <strong>${country}</strong> | Vanity Plate: <strong>${plate}</strong><br>
    Total Order Value: <strong>$${total.toLocaleString()}</strong>
  `;

  console.log(`[Showroom] ✅ Reservation confirmed for ${name}: Order Ref ${orderRef}, Total: $${total.toLocaleString()}`);
  card.scrollIntoView({ behavior: 'smooth' });
}

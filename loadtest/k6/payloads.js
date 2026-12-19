// Generators for realistic request bodies.

const WORKOUT_TYPES = ['easy', 'easy', 'easy', 'recovery', 'long', 'tempo', 'interval'];
const TITLES = {
  easy: 'Easy Run', recovery: 'Recovery Jog', long: 'Sunday Long Run',
  tempo: 'Tempo Session', interval: 'Track Intervals',
};
const SHOES = [
  ['Adidas', 'Supernova Rise 3'], ['Nike', 'Pegasus 41'], ['ASICS', 'Novablast 5'],
  ['Hoka', 'Clifton 10'], ['Saucony', 'Ride 18'], ['Brooks', 'Ghost 17'],
];

export function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function randFloat(min, max) {
  return Math.random() * (max - min) + min;
}

export function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

/** A running activity with one split per km, started within the last 7 days. */
export function newActivity(shoeId) {
  const workoutType = pick(WORKOUT_TYPES);
  const km = workoutType === 'long' ? randInt(14, 25)
    : workoutType === 'recovery' ? randInt(3, 6)
    : randInt(5, 12);
  const basePace = { easy: 330, recovery: 370, long: 340, tempo: 285, interval: 265 }[workoutType];

  const splits = [];
  let totalSec = 0;
  for (let i = 1; i <= km; i++) {
    const sec = basePace + randInt(-15, 15);
    totalSec += sec;
    splits.push({
      split_number: i,
      distance_km: 1.0,
      duration_sec: sec,
      elevation_gain_m: Math.round(randFloat(0, 20) * 10) / 10,
    });
  }

  const startedAt = new Date(Date.now() - randInt(0, 6 * 24 * 3600) * 1000);

  return {
    title: `${TITLES[workoutType]} (k6)`,
    workout_type: workoutType,
    total_distance_km: km,
    total_duration_sec: totalSec,
    perceived_exertion: randInt(2, 9),
    shoe_id: shoeId || null,
    started_at: startedAt.toISOString(),
    splits,
  };
}

export function newShoe() {
  const [brand, model] = pick(SHOES);
  return {
    brand,
    model,
    nickname: 'k6 test shoe',
    max_lifespan_km: 800,
    is_default: true,
  };
}

// Adjust the fields if your UserProfileUpdate schema has different names or limits.
export function profileUpdate() {
  return {
    height_cm: randInt(160, 195),
    weight_kg: randInt(55, 90),
    resting_hr: randInt(45, 65),
    max_hr: randInt(175, 200),
    baseline_pace_sec_per_km: randInt(280, 360),
    weekly_distance_goal_km: randInt(20, 70),
  };
}

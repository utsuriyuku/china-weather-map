"""
每日定时任务脚本：刷新 data/weather_grid.json 的全部 206 个高密度点 22 天实况+预报数据，
并同步到微信小程序 data/weather_grid.json（供 GitHub Actions 每日自动执行）。
"""
import json
import os
import shutil
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GRID_PATH = os.path.join(ROOT, "data", "weather_grid.json")
MP_GRID_PATH = os.path.join(ROOT, "miniprogram", "data", "weather_grid.json")

DAILY_VARS = ",".join([
    "weather_code", "temperature_2m_max", "temperature_2m_min", "temperature_2m_mean",
    "precipitation_sum", "rain_sum", "snowfall_sum", "precipitation_probability_max",
    "cloud_cover_mean", "wind_speed_10m_max", "relative_humidity_2m_mean"
])

def main():
    with open(GRID_PATH, "r", encoding="utf-8") as f:
        grid = json.load(f)

    stations = grid["stations"]
    chunk_size = 45
    new_dates = None

    for i in range(0, len(stations), chunk_size):
        chunk = stations[i:i + chunk_size]
        lats = ",".join(str(s["lat"]) for s in chunk)
        lons = ",".join(str(s["lon"]) for s in chunk)
        url = (
            f"https://api.open-meteo.com/v1/forecast?latitude={lats}&longitude={lons}"
            f"&daily={DAILY_VARS}&past_days=8&forecast_days=15&timezone=Asia%2FShanghai"
        )
        print(f"Daily weather batch {i//chunk_size + 1} ({len(chunk)} pts)...")
        for attempt in range(3):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "ChinaWeatherStarMap/2.0 (daily-bot)"})
                with urllib.request.urlopen(req, timeout=35) as r:
                    payload = json.loads(r.read().decode("utf-8"))
                break
            except Exception as e:
                print(f"  retry {attempt+1}: {e}")
                time.sleep(2)
        if isinstance(payload, dict):
            payload = [payload]
        if new_dates is None:
            new_dates = payload[0]["daily"]["time"][1:]

        for st, item in zip(chunk, payload):
            d = item["daily"]
            start = 1
            t_max = d["temperature_2m_max"]
            t_min = d["temperature_2m_min"]
            t_mean = d["temperature_2m_mean"]
            for k in range(len(t_mean)):
                if t_mean[k] is None:
                    t_mean[k] = round(((t_max[k] or 0.0) + (t_min[k] or 0.0)) / 2, 1)
            st["tmax"] = [round(v, 1) if v is not None else 0.0 for v in t_max[start:]]
            st["tmin"] = [round(v, 1) if v is not None else 0.0 for v in t_min[start:]]
            st["tmean"] = [round(v, 1) if v is not None else 0.0 for v in t_mean[start:]]
            st["delta"] = [round((t_mean[k] or 0.0) - (t_mean[k - 1] or 0.0), 1) for k in range(start, len(t_mean))]
            st["rain"] = [round(v, 1) if v is not None else 0.0 for v in d["rain_sum"][start:]]
            st["snow"] = [round(v, 1) if v is not None else 0.0 for v in d["snowfall_sum"][start:]]
            st["prob"] = [int(round(v)) if v is not None else 0 for v in d["precipitation_probability_max"][start:]]
            st["cloud"] = [int(round(v)) if v is not None else 0 for v in d["cloud_cover_mean"][start:]]
            st["wind"] = [round(v, 1) if v is not None else 0.0 for v in d["wind_speed_10m_max"][start:]]
            st["hum"] = [int(round(v)) if v is not None else 50 for v in d["relative_humidity_2m_mean"][start:]]
            st["code"] = [int(v) if v is not None else 0 for v in d["weather_code"][start:]]
        time.sleep(0.35)

    if new_dates:
        grid["dates"] = new_dates
        grid["todayIndex"] = 7
        grid["todayDate"] = new_dates[7]
    with open(GRID_PATH, "w", encoding="utf-8") as f:
        json.dump(grid, f, ensure_ascii=False, separators=(",", ":"))
    if os.path.exists(os.path.dirname(MP_GRID_PATH)):
        shutil.copyfile(GRID_PATH, MP_GRID_PATH)
    print(f"Refreshed {len(stations)} stations ({grid['dates'][0]} ~ {grid['dates'][-1]})!")

if __name__ == "__main__":
    main()

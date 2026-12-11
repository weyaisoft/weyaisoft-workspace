# Add a technician coverage export to the daily report

Dispatch needs one row per technician with their visit count and occupied time for a UTC day. A technician can have multiple tickets open on the same visit, so overlapping time counts once. Clip overnight visits at the day boundaries.

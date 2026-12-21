# Where the two lanes disagreed

Nowhere. All 16 rows have the same result from both lanes, on all three devices.

Cursor listed six more things in `lane-b-verdict.json` under `missed`. Each was checked and has a ticket:

| What Cursor saw                                                            | Where it went                                                                                                      |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Speed readings are sent before the cookie banner is answered               | UNI-4247, D-12. Lane A's log shows the same requests                                                               |
| The invitation page stays on "Accepting your invitation"                   | UNI-4201, D-11. It hung because the read-only fixture stopped the request, which is what a dropped connection does |
| The reset page still shows the password boxes when there is no link code   | UNI-4201, D-11                                                                                                     |
| The page-not-found screen sends two robots tags that contradict each other | UNI-4243, D-10                                                                                                     |
| The reset page asks search engines to list it                              | UNI-4243, D-10                                                                                                     |
| The health page says "required: ok" and "unhealthy" in one answer          | SYN-1191, D-05                                                                                                     |

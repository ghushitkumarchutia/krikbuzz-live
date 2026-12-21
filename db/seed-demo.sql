INSERT INTO matches(id, team_a, team_b) VALUES ('demo','RIV','HIL')
ON CONFLICT (id) DO NOTHING;

INSERT INTO players(match_id, player_id, team, name, batting_order, can_bowl)
SELECT 'demo', n, CASE WHEN n <= 11 THEN 'RIV' ELSE 'HIL' END,
       name, (n - 1) % 11 + 1, (n - 1) % 11 >= 5
FROM unnest(ARRAY[
  'Arin Das','Milan Ray','Kabir Dev','Rohan Sen','Dev Sethi','Ishaan Bose',
  'Amal Raj','Neel Paul','Aman Kale','Farhan Ali','Vikram Roy',
  'Ira Nath','Tara Dev','Meera Sah','Kavya Rana','Diya Jain','Anya Ghosh',
  'Riya Patil','Esha Menon','Sana Khan','Kiran Pal','Avni Sen'
]) WITH ORDINALITY AS roster(name,n)
ON CONFLICT (match_id, player_id) DO NOTHING;

INSERT INTO innings(match_id, innings, batting_team, striker, non_striker, status)
SELECT id, 1, team_a, 1, 2, 'active' FROM matches WHERE id = 'demo' AND last_seq = 0
ON CONFLICT (match_id, innings) DO NOTHING;

INSERT INTO overs(match_id, innings, over_no, state)
SELECT id, 1, 1, 'open' FROM matches WHERE id = 'demo' AND last_seq = 0
ON CONFLICT (match_id, innings, over_no) DO NOTHING;

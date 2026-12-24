import Mathlib.Data.Finset.Card
import «tree-core.types»

open Classical in
/-- How many of `titles` are `base` followed by a number `n` or higher. -/
noncomputable def takenFrom (titles : Std.HashSet String) (base : String) (n : Nat) : Nat :=
  (titles.toList.toFinset.filter fun t => ∃ m, n ≤ m ∧ t = base ++ toString m).card

/-- Each taken title that a numbering loop skips leaves fewer to skip, so the loop ends. -/
theorem takenFrom_succ_lt {titles : Std.HashSet String} {base t : String} {n : Nat}
    (ht : t = base ++ toString n) (h : titles.contains t) :
    takenFrom titles base (n + 1) < takenFrom titles base n := by
  classical
  subst ht
  refine Finset.card_lt_card (Finset.ssubset_iff_of_subset ?_ |>.mpr ⟨base ++ toString n, ?_, ?_⟩)
  · intro t
    simp only [Finset.mem_filter]
    exact fun ⟨ht, m, hm, e⟩ => ⟨ht, m, by omega, e⟩
  · exact Finset.mem_filter.mpr ⟨by simpa using h, n, le_refl n, rfl⟩
  · simp only [Finset.mem_filter, not_and, not_exists]
    intro _ m hm e
    have : n = m := Nat.repr_inj.mp (by simpa using e)
    omega

grind_pattern takenFrom_succ_lt => takenFrom titles base (n + 1), titles.contains t

/-- Bounds the parents `pathToRoot` can still visit: cards not in `seen`, plus one parent with no card. -/
def stepsLeft (nodes : Std.HashMap String TreeNodeFields) (seen : Std.HashSet String) (current : String) : Nat :=
  2 * (nodes.keys.toFinset.filter fun t => !seen.contains t).card + if current = "" then 0 else 1

@[grind .] theorem stepsLeft_lt {nodes : Std.HashMap String TreeNodeFields} {seen : Std.HashSet String}
    {current : String} (hc : current ≠ "") (hs : seen.contains current = false) :
    stepsLeft nodes (seen.insert current) (Pure.parentOf nodes current) < stepsLeft nodes seen current := by
  have sub : (nodes.keys.toFinset.filter fun t => !(seen.insert current).contains t) ⊆
      nodes.keys.toFinset.filter fun t => !seen.contains t := by
    intro t; simp; grind
  unfold stepsLeft
  by_cases hn : nodes.contains current
  · have := Finset.card_lt_card (Finset.ssubset_iff_of_subset sub |>.mpr ⟨current, by simp_all, by simp⟩)
    simp only [hc, ite_false]
    split <;> omega
  · have := Finset.card_le_card sub
    simp_all [Pure.parentOf]

theorem unshift_succ (a : Array String) (x : String) (k : Nat) : (#[x] ++ a)[k + 1]! = a[k]! := by
  grind

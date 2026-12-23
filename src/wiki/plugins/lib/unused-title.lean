import LemmaScript
import Mathlib.Data.Finset.Card

/-! Shows that loops which number a title until it is unused always end. -/

open Classical in
/-- How many of `titles` are `pre`, a number `n` or higher, then `post`. -/
noncomputable def takenFrom (titles : Std.HashSet String) (pre post : String) (n : Nat) : Nat :=
  (titles.toList.toFinset.filter fun t => ∃ m, n ≤ m ∧ t = pre ++ toString m ++ post).card

/-- Each taken title that a loop skips leaves fewer to skip. -/
theorem takenFrom_succ_lt {titles : Std.HashSet String} {pre post t : String} {n : Nat}
    (ht : t = pre ++ toString n ++ post) (h : titles.contains t) :
    takenFrom titles pre post (n + 1) < takenFrom titles pre post n := by
  classical
  subst ht
  refine Finset.card_lt_card (Finset.ssubset_iff_of_subset ?_ |>.mpr ⟨pre ++ toString n ++ post, ?_, ?_⟩)
  · intro t
    simp only [Finset.mem_filter]
    exact fun ⟨ht, m, hm, e⟩ => ⟨ht, m, by omega, e⟩
  · exact Finset.mem_filter.mpr ⟨by simpa using h, n, le_refl n, rfl⟩
  · simp only [Finset.mem_filter, not_and, not_exists]
    intro _ m hm e
    have : n = m := Nat.repr_inj.mp (by simpa using e)
    omega

grind_pattern takenFrom_succ_lt => takenFrom titles pre post (n + 1), titles.contains t

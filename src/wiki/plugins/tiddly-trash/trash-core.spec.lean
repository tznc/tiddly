import Mathlib.Data.Finset.Card
import «trash-core.types»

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

theorem isJournalByConfiguredTags_iff (tiddlerTags journalTags : Array String) :
    Pure.isJournalByConfiguredTags tiddlerTags journalTags = true ↔
      ∃ t, journalTags.contains t ∧ tiddlerTags.contains t := by
  unfold Pure.isJournalByConfiguredTags
  split
  · rename_i h
    simp [Array.size_eq_zero_iff.mp h]
  · simp [Array.any_eq_true, Std.HashSet.contains_ofList, Array.mem_iff_getElem]

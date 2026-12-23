import «org-outline.def»

set_option velvet.semantics.termination "total"

prove_correct headingAt by
  velvet_vcgen [headingAt] with finish

prove_correct subtreeEnd by
  velvet_vcgen [subtreeEnd] with (expose_names; try finish)
  · split at h_loop <;> simp_all; omega
  · split at h_loop <;> simp_all <;> omega
  · split at h_loop <;> simp_all <;> grind

prove_correct siblingAbove by
  velvet_vcgen [siblingAbove] with finish

prove_correct swapSections by
  velvet_vcgen [swapSections] with (expose_names; try finish)
  · rfl
  · rfl
  · rfl
  · exact swap_perm require_1 require_2
  · intro k hk hm
    have : ((k : Int) - start + «end» - mid).toNat = k - start + («end» - mid) := by omega
    rw [this]
    grind [Pure.swapSections]
  · intro k hk hm
    have : ((k : Int) - mid).toNat = k - mid := by omega
    rw [this]
    grind [Pure.swapSections]

prove_correct moveSubtree by
  velvet_vcgen [moveSubtree] with expose_names
  all_goals try omega
  · simp at if_cond_2; omega
  · exact Int.toNat_le.mpr ensures_2_2
  · grind
  · rw [ensures_1_3, ensures_2_3]; exact ensures_4
  · intro hne
    have hl : line < _t1 := lt_subtreeEnd require_1 ensures_1_1 (by omega) ensures_3 ensures_3_1 hne require_2
    rw [ensures_3_3, ensures_1_3, ← ensures_5 line.toNat (by omega) (by omega)]
    simp only [Int.toNat_of_nonneg, require_1, h, h_1, h_2]
    rw [show line + _t2 - _t1 - _t0 = line - _t0 + _t2 - _t1 by omega]
  · exact Int.toNat_le.mpr ensures_2_1
  · grind
  · rw [ensures_1_3, ensures_2_3]; exact ensures_4
  · intro hne
    have hl : line < _t1 := lt_subtreeEnd require_1 ensures_1_1 (by omega) ensures_3 ensures_3_1 hne require_2
    rw [ensures_3_2, ensures_1_3, ← ensures_6 line.toNat (by omega) (by omega)]
    simp only [Int.toNat_of_nonneg, require_1, h, h_1]
    rw [show line - (_t0 - _t4) - _t4 = line - _t0 by omega]

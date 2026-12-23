import «snapshot-gc.def»

set_option velvet.semantics.termination "total"

prove_correct unreferenced by
  velvet_vcgen [unreferenced] with (expose_names; try finish)
  all_goals simp [Pure.unreferenced]; grind
